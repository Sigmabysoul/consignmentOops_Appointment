import { NextRequest, NextResponse } from "next/server";
import { canManageLabels, canSeeOrder, type PermissionHolder } from "@/lib/permissions";
import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isReadableInAppointmentApp, isVisibleInAppointmentApp } from "@/lib/order-filters";
import {
  DOCUMENT_SLOTS,
  courierLabelSlotFor,
  isCourierLabelSlot,
  isSlotShownFor,
  LOGISTICS_HANDOFF_KEY,
  MAX_DOCUMENT_BYTES,
  OrderDocumentView,
  consignmentAppUrl,
  isAcceptedForSlot,
  safeFileName,
  slotConfig,
  slotForDocType,
} from "@/lib/order-documents";
import { invoicePoMismatch, readTaxInvoiceText, looksLikeTaxInvoice } from "@/lib/tax-invoice-reader";
import { pdfToLayoutText } from "@/lib/server/pdf-text";
import { syncInvoiceFromDocuments, syncOrderValueEstimate } from "@/lib/server/invoice-sync";
import { ewayBillNumberOnFile, mentionsEwayBill, readEwayBillText } from "@/lib/eway-bill-reader";
import { withJuniorReview } from "@/lib/junior-review-route";

export const dynamic = "force-dynamic";

async function loadVisibleOrder(id: string, user: PermissionHolder, readOnly = false) {
  const order = await db.consignmentOrder.findUnique({
    where: { id },
    select: {
      id: true,
      roPoNumber: true,
      channel: true,
      courierPartner: true,
      status: true,
      courierStatus: true,
      isDeleted: true,
      isArchived: true,
      customData: true,
    },
  });
  return order && (readOnly ? isReadableInAppointmentApp(order) : isVisibleInAppointmentApp(order)) && canSeeOrder(user, order.channel) ? order : null;
}

function toView(orderId: string, doc: { id: string; docType: string; fileName: string; fileUrl: string; fileSize: number | null; createdAt: Date; uploadedByName: string | null; blob: { documentId: string } | null }): OrderDocumentView | null {
  const slot = slotForDocType(doc.docType);
  if (!slot) return null;
  let viewUrl: string | null = null;
  if (doc.blob) viewUrl = `/api/orders/${orderId}/documents/${doc.id}`;
  else if (/^https?:\/\//i.test(doc.fileUrl)) viewUrl = doc.fileUrl;
  else if (doc.fileUrl.startsWith("/")) viewUrl = `${consignmentAppUrl()}${doc.fileUrl}`; // main app vault file
  return {
    id: doc.id,
    slot,
    docType: doc.docType,
    fileName: doc.fileName,
    fileSize: doc.fileSize,
    uploadedAt: doc.createdAt.toISOString(),
    uploadedByName: doc.uploadedByName,
    viewUrl,
  };
}

/** GET — the order's tax invoice, shipping label and POD documents (newest first). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const { id } = await params;
    const order = await loadVisibleOrder(id, user, true);
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    // An invoice uploaded in the main app is read here once, so the booking desk has its value.
    const invoice = await syncInvoiceFromDocuments(id).catch((e) => {
      console.error("[documents] invoice sync failed:", e);
      return null;
    });

    // No tax invoice yet: the value printed on the RO / PO, for rate comparison only.
    const orderValue = invoice?.value
      ? null
      : await syncOrderValueEstimate(id).catch((e) => {
          console.error("[documents] order value read failed:", e);
          return null;
        });

    const docTypes = DOCUMENT_SLOTS.flatMap((s) => s.docTypes);
    const docs = await db.orderDocument.findMany({
      where: { orderId: id, docType: { in: docTypes } },
      select: {
        id: true,
        docType: true,
        fileName: true,
        fileUrl: true,
        fileSize: true,
        createdAt: true,
        uploadedByName: true,
        blob: { select: { documentId: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const custom = (order.customData as any) || {};
    const barcodes = custom.shippingLabelBarcodes;
    return NextResponse.json({
      documents: docs.map((d) => toView(id, d)).filter(Boolean),
      // Only the count: the AWBs themselves are scan targets and never reach the browser
      shippingLabelBarcodeCount: Array.isArray(barcodes) ? barcodes.length : 0,
      ewayBillNumber: ewayBillNumberOnFile(custom),
      invoice,
      orderValue,
    });
  } catch (error: any) {
    console.error("[documents] list failed:", error);
    return NextResponse.json({ error: "Failed to load documents" }, { status: 500 });
  }
}

/**
 * POST multipart { file, slot } — upload one order document. Every file is stored in the shared
 * database (OrderDocument + DocumentBlob), so both apps list and open it:
 * - tax invoice, e-way bill: read here (invoice value, e-way bill number);
 * - docket paper: one per order, a new upload replaces the earlier one;
 * - courier shipping label, appointment slip: then handed to the main app, which extracts the box
 *   AWBs for BoxTrace / reads the appointment ID, date and slot (see handOffToMainApp).
 * POD goes through Mark Delivered, never through this route.
 */
async function postHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isLogisticsAuthorized) return NextResponse.json({ error: "Forbidden: Access restricted" }, { status: 403 });

    const { id } = await params;
    const order = await loadVisibleOrder(id, user);
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    const form = await req.formData();
    const slot = slotConfig(String(form.get("slot") || ""));
    if (!slot) return NextResponse.json({ error: "Unknown document type." }, { status: 400 });
    if (slot.storage === "mark-delivered") {
      return NextResponse.json(
        { error: "Upload the POD with Mark Delivered: it records the delivery and the proof together.", code: "POD_VIA_MARK_DELIVERED" },
        { status: 400 }
      );
    }

    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Attach a file." }, { status: 400 });
    const f = file as File;
    const fileName = safeFileName(f.name, `${slot.slot.toLowerCase()}.pdf`);
    if (f.size === 0) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
    if (f.size > MAX_DOCUMENT_BYTES) {
      return NextResponse.json({ error: `File is too large. Maximum size is ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB.` }, { status: 413 });
    }
    if (!isAcceptedForSlot(slot, fileName)) {
      return NextResponse.json({ error: `${slot.label} must be one of: ${slot.extensions.join(", ")}` }, { status: 415 });
    }
    const actor = user.name || user.username;

    if (slot.slot === "TAX_INVOICE") {
      const buffer = Buffer.from(await f.arrayBuffer());
      const docId = crypto.randomUUID();

      // Read the invoice value (and number / PO / e-way bill) so nobody has to type it.
      const isPdf = fileName.toLowerCase().endsWith(".pdf");
      const text = isPdf ? await pdfToLayoutText(buffer) : null;
      const read = text ? readTaxInvoiceText(text) : null;
      // A readable PDF that is not an invoice at all (GRN, RO, e-way bill …) is refused outright.
      if (text && text.trim().length > 40 && read && read.invoiceValue === null && !looksLikeTaxInvoice(text)) {
        return NextResponse.json(
          { error: "This file does not look like a tax invoice (no invoice heading, number or total). Check you picked the right file.", code: "NOT_AN_INVOICE" },
          { status: 422 }
        );
      }
      const poMismatch = read ? invoicePoMismatch(read, order.roPoNumber) : false;
      const invoiceProblem = !isPdf
        ? "The invoice is an image, so its value could not be read. Upload the PDF invoice."
        : !read
        ? "No text could be read from this PDF (it may be a scan). Upload the PDF exported from the billing software."
        : poMismatch
        ? `This invoice is for PO ${read.poNumber}, not ${order.roPoNumber}, so its value was not used. Check you picked the right file.`
        : read.invoiceValue === null
        ? "The invoice total could not be found in this PDF."
        : null;
      const applyValue = !invoiceProblem && read?.invoiceValue != null;
      // The invoice number goes to the order's invoiceNo (shown in the main app) whenever it was read
      // and the invoice is for this PO, even if its total could not be read.
      const invoiceNumber = read?.invoiceNumber && !poMismatch ? read.invoiceNumber.trim() : null;

      const doc = await db.$transaction(async (tx) => {
        const created = await tx.orderDocument.create({
          data: {
            id: docId,
            orderId: id,
            roPoNumber: order.roPoNumber,
            channel: order.channel,
            docType: slot.docTypes[0],
            fileName,
            // The main app serves blobs at this path; this app at /api/orders/:id/documents/:docId
            fileUrl: `/api/documents/${docId}/file`,
            fileSize: buffer.length,
            mimeType: f.type || null,
            uploadedById: user.id,
            uploadedByName: actor,
            blob: { create: { data: buffer } },
          },
          select: { id: true, docType: true, fileName: true, fileUrl: true, fileSize: true, createdAt: true, uploadedByName: true, blob: { select: { documentId: true } } },
        });
        if (invoiceNumber) {
          const current = await tx.consignmentOrder.findUnique({ where: { id }, select: { invoiceNo: true } });
          if ((current?.invoiceNo || "").trim() !== invoiceNumber) {
            await tx.consignmentOrder.update({ where: { id }, data: { invoiceNo: invoiceNumber } });
            await tx.auditLog.create({
              data: {
                orderId: id,
                userId: user.id,
                userName: actor,
                userRole: null,
                action: "UPDATE",
                fieldChanged: "invoiceNo",
                oldValue: current?.invoiceNo || "(none)",
                newValue: invoiceNumber,
                metadata: { app: "Appointment Management", source: "tax invoice", fileName },
              },
            });
          }
        }
        if (applyValue && read) {
          const current = await tx.consignmentOrder.findUnique({ where: { id }, select: { customData: true } });
          const custom = ((current?.customData as Record<string, unknown> | null) || {}) as Record<string, any>;
          const previous = custom.invoice?.value ?? null;
          await tx.consignmentOrder.update({
            where: { id },
            data: {
              customData: {
                ...custom,
                invoice: {
                  value: read.invoiceValue,
                  number: read.invoiceNumber,
                  poNumber: read.poNumber,
                  ewayBillNumber: read.ewayBillNumber,
                  documentId: docId,
                  fileName,
                  readAt: new Date().toISOString(),
                  readBy: actor,
                },
              },
            },
          });
          await tx.auditLog.create({
            data: {
              orderId: id,
              userId: user.id,
              userName: actor,
              userRole: null,
              action: "UPDATE",
              fieldChanged: "invoiceValue",
              oldValue: previous === null ? "(none)" : String(previous),
              newValue: String(read.invoiceValue),
              metadata: { app: "Appointment Management", source: "tax invoice", fileName, invoiceNumber: read.invoiceNumber },
            },
          });
        }
        await tx.auditLog.create({
          data: {
            orderId: id,
            userId: user.id,
            userName: actor,
            userRole: null,
            action: "UPDATE",
            fieldChanged: "taxInvoice",
            oldValue: "(none)",
            newValue: fileName,
            metadata: { app: "Appointment Management", channel: order.channel, roPoNumber: order.roPoNumber },
          },
        });
        return created;
      });
      return NextResponse.json({
        success: true,
        document: toView(id, doc),
        invoice: {
          value: applyValue ? read!.invoiceValue : null,
          number: read?.invoiceNumber ?? null,
          poNumber: read?.poNumber ?? null,
          ewayBillNumber: read?.ewayBillNumber ?? null,
          problem: invoiceProblem,
        },
      });
    }

    if (slot.storage === "local") {
      // E-way bill / docket paper: kept with the order so both apps can open it
      const buffer = Buffer.from(await f.arrayBuffer());
      const docId = crypto.randomUUID();

      // E-way bill: read its 12-digit number so booking forms are filled without typing it.
      const isEway = slot.slot === "EWAY_BILL";
      const isPdf = fileName.toLowerCase().endsWith(".pdf");
      const ewayText = isEway && isPdf ? await pdfToLayoutText(buffer) : null;
      if (ewayText && ewayText.trim().length > 40 && !mentionsEwayBill(ewayText)) {
        return NextResponse.json(
          { error: "This file does not look like an e-way bill (it never mentions one). Check you picked the right file.", code: "NOT_AN_EWAY_BILL" },
          { status: 422 }
        );
      }
      const ewayRead = ewayText ? readEwayBillText(ewayText) : null;
      const ewayProblem = !isEway
        ? null
        : !isPdf
        ? "The e-way bill is an image, so its number could not be read. Type it in the booking form, or upload the PDF."
        : !ewayText
        ? "No text could be read from this PDF (it may be a scan). Type the number in the booking form."
        : !ewayRead?.number
        ? "The 12-digit e-way bill number could not be found in this PDF."
        : null;

      const doc = await db.$transaction(async (tx) => {
        const previous = await tx.orderDocument.findFirst({
          where: { orderId: id, docType: { in: slot.docTypes } },
          orderBy: { createdAt: "desc" },
          select: { fileName: true },
        });
        // One docket per order: the new file replaces the earlier one(s) (their blobs cascade)
        if (slot.single) {
          await tx.orderDocument.deleteMany({ where: { orderId: id, docType: { in: slot.docTypes } } });
        }
        const created = await tx.orderDocument.create({
          data: {
            id: docId,
            orderId: id,
            roPoNumber: order.roPoNumber,
            channel: order.channel,
            docType: slot.docTypes[0],
            fileName,
            fileUrl: `/api/documents/${docId}/file`,
            fileSize: buffer.length,
            mimeType: f.type || null,
            uploadedById: user.id,
            uploadedByName: actor,
            blob: { create: { data: buffer } },
          },
          select: { id: true, docType: true, fileName: true, fileUrl: true, fileSize: true, createdAt: true, uploadedByName: true, blob: { select: { documentId: true } } },
        });
        if (isEway && ewayRead?.number) {
          const current = await tx.consignmentOrder.findUnique({ where: { id }, select: { customData: true } });
          const custom = ((current?.customData as Record<string, unknown> | null) || {}) as Record<string, any>;
          const previousNumber = custom.ewayBill?.number ?? null;
          await tx.consignmentOrder.update({
            where: { id },
            data: {
              customData: {
                ...custom,
                ewayBill: {
                  number: ewayRead.number,
                  validUntil: ewayRead.validUntil,
                  documentId: docId,
                  fileName,
                  readAt: new Date().toISOString(),
                  readBy: actor,
                },
              },
            },
          });
          if (previousNumber !== ewayRead.number) {
            await tx.auditLog.create({
              data: {
                orderId: id,
                userId: user.id,
                userName: actor,
                userRole: null,
                action: "UPDATE",
                fieldChanged: "ewayBillNumber",
                oldValue: previousNumber ? String(previousNumber) : "(none)",
                newValue: ewayRead.number,
                metadata: { app: "Appointment Management", source: "e-way bill", fileName },
              },
            });
          }
        }
        await tx.auditLog.create({
          data: {
            orderId: id,
            userId: user.id,
            userName: actor,
            userRole: null,
            action: "UPDATE",
            fieldChanged: isEway ? "ewayBill" : "docketPaper",
            oldValue: previous?.fileName || "(none)",
            newValue: fileName,
            metadata: { app: "Appointment Management", channel: order.channel, roPoNumber: order.roPoNumber },
          },
        });
        return created;
      });
      return NextResponse.json({
        success: true,
        document: toView(id, doc),
        ...(isEway
          ? { ewayBill: { number: ewayRead?.number ?? null, validUntil: ewayRead?.validUntil ?? null, problem: ewayProblem } }
          : {}),
      });
    }

    // Shipping label / appointment slip: stored here, then processed by the main consignment app
    const isLabel = isCourierLabelSlot(slot.slot);
    if (isLabel && !canManageLabels(user, order.channel)) {
      return NextResponse.json(
        { error: `Forbidden: uploading courier shipping labels needs the 'Shipping labels' permission on ${order.channel}.` },
        { status: 403 }
      );
    }
    // One label kind per courier: courier shipping label (Delhivery / Amazon ATS), Flipkart box label (Ekart)
    if (isLabel && !isSlotShownFor(slot, order)) {
      const want = slotConfig(courierLabelSlotFor(order) || "");
      return NextResponse.json(
        {
          error: want
            ? `This order ships by ${order.courierPartner || "its platform courier"}: upload the ${want.label.toLowerCase()} instead.`
            : `No courier label for this order's courier (${order.courierPartner || "none"}): labels are for Delhivery / Amazon ATS or Ekart.`,
          code: "WRONG_LABEL_FOR_COURIER",
        },
        { status: 400 }
      );
    }
    const handoff = await handOffToMainApp({
      order,
      slotLabel: slot.label,
      docType: slot.docTypes[0],
      // Slips are named APPOINTMENT_SLIP_* so the main app's vault and printers recognise them
      fileName: !isLabel && !fileName.toUpperCase().startsWith("APPOINTMENT_SLIP_") ? `APPOINTMENT_SLIP_${fileName}` : fileName,
      file: f,
      user: { id: user.id, name: actor },
    });
    if (!handoff.ok) return NextResponse.json({ error: handoff.error, code: handoff.code }, { status: handoff.httpStatus });
    const data = handoff.data;

    if (!isLabel) {
      // Only what the desk shows: the values read and which fields were filled (no order payload)
      const slip = data?.appointmentSlip || {};
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
      return NextResponse.json({
        success: true,
        appointmentSlip: {
          appointmentId: typeof slip.appointmentId === "string" ? slip.appointmentId : null,
          appointmentDate: typeof slip.appointmentDate === "string" ? slip.appointmentDate : null,
          appointmentSlot: typeof slip.appointmentSlot === "string" ? slip.appointmentSlot : null,
          updatedFields: list(slip.updatedFields),
          unreadFields: list(slip.unreadFields),
          deniedFields: list(slip.deniedFields),
        },
      });
    }
    return NextResponse.json({
      success: true,
      // AWB values stay server-side (scan targets); the desk only needs to know how many were read
      extractedBarcodeCount: Number(data?.extractedBarcodeCount) || 0,
    });
  } catch (error: any) {
    console.error("[documents] upload failed:", error);
    return NextResponse.json({ error: "Failed to upload the document" }, { status: 500 });
  }
}

type HandoffResult =
  | { ok: true; data: any }
  | { ok: false; httpStatus: number; error: string; code?: string };

/**
 * Stores a shipping label / appointment slip in the shared database and asks the main app to
 * process it (POST <main app>/api/documents/<id>/process). The main app processes only documents
 * marked as a pending handoff, once, with the uploader's permissions there, so this needs no
 * session shared between the two apps. If the main app cannot process it, the stored file is
 * removed again and the error is returned, so the operator simply uploads again.
 */
async function handOffToMainApp(params: {
  order: { id: string; roPoNumber: string; channel: string };
  slotLabel: string;
  docType: string;
  fileName: string;
  file: File;
  user: { id: string; name: string };
}): Promise<HandoffResult> {
  const { order, slotLabel, docType, fileName, file, user } = params;
  const buffer = Buffer.from(await file.arrayBuffer());
  const docId = crypto.randomUUID();
  await db.orderDocument.create({
    data: {
      id: docId,
      orderId: order.id,
      roPoNumber: order.roPoNumber,
      channel: order.channel,
      docType,
      fileName,
      // The main app serves blobs at this path; this app at /api/orders/:id/documents/:docId
      fileUrl: `/api/documents/${docId}/file`,
      fileSize: buffer.length,
      mimeType: file.type || (fileName.toLowerCase().endsWith(".pdf") ? "application/pdf" : null),
      uploadedById: user.id,
      uploadedByName: user.name,
      extractedData: { [LOGISTICS_HANDOFF_KEY]: { status: "pending", from: "appointment-app", requestedAt: new Date().toISOString() } },
      blob: { create: { data: buffer } },
    },
  });

  const handoffStatus = async (): Promise<string | null> => {
    const stored = await db.orderDocument.findUnique({ where: { id: docId }, select: { extractedData: true } }).catch(() => null);
    return stored ? (stored.extractedData as any)?.[LOGISTICS_HANDOFF_KEY]?.status ?? null : null;
  };

  /**
   * After a lost reply (timeout, proxy 502/504), the main app may still be working on the file.
   * Wait for it to leave "processing" instead of deleting a label the main app is about to (or
   * already did) attach: deleting it left the order pointing at a missing label file.
   */
  const settle = async (): Promise<string | null> => {
    let status = await handoffStatus();
    const until = Date.now() + 60_000;
    while (status === "processing" && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 2_000));
      status = await handoffStatus();
    }
    return status;
  };

  /** Removes the stored file unless the main app finished (or is still) processing it. */
  const discard = async (): Promise<"done" | "processing" | "removed"> => {
    const status = await settle();
    if (status === "done") return "done";
    if (status === "processing") return "processing";
    await db.orderDocument.delete({ where: { id: docId } }).catch(() => {});
    return "removed";
  };

  const stillProcessing: HandoffResult = {
    ok: false,
    httpStatus: 504,
    code: "MAIN_APP_SLOW",
    error: `The main app is still reading the ${slotLabel.toLowerCase()}. It is saved; refresh in a minute to see it (do not upload it again).`,
  };

  let res: Response;
  try {
    res = await fetch(`${consignmentAppUrl()}/api/documents/${docId}/process`, {
      method: "POST",
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    console.error("[documents] main app unreachable:", err);
    const outcome = await discard();
    if (outcome === "done") return { ok: true, data: await processedData() };
    if (outcome === "processing") return stillProcessing;
    return {
      ok: false,
      httpStatus: 502,
      code: "MAIN_APP_UNREACHABLE",
      error: `The main consignment app could not be reached, so the ${slotLabel.toLowerCase()} was not saved. Try again, or upload it in the main app.`,
    };
  }
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data) {
    // A proxy timeout (502/504, HTML body) is not the main app refusing the file: check what happened.
    const outcome = await discard();
    if (outcome === "done") return { ok: true, data: await processedData() };
    if (outcome === "processing") return stillProcessing;
    return {
      ok: false,
      httpStatus: res.status >= 400 && res.status < 500 ? res.status : 502,
      error: data?.error || `The main app could not process the ${slotLabel.toLowerCase()} (HTTP ${res.status}).`,
    };
  }
  return { ok: true, data };

  /** What the main app recorded on the document when its reply was lost. */
  async function processedData(): Promise<any> {
    const stored = await db.orderDocument.findUnique({ where: { id: docId }, select: { extractedData: true } }).catch(() => null);
    const ex = (stored?.extractedData as any) || {};
    return {
      extractedBarcodeCount: Number(ex.barcodeCount) || 0,
      appointmentSlip: {
        appointmentId: ex.appointmentId ?? null,
        appointmentDate: ex.appointmentDate ?? null,
        appointmentSlot: ex.appointmentSlot ?? null,
        updatedFields: [],
        unreadFields: [],
        deniedFields: [],
      },
    };
  }
}

/** Junior logistics manager: recorded as "Needs approval" once it succeeds. */
export const POST = withJuniorReview(postHandler, (body) => {
  const doc = body?.document;
  const slot = String(doc?.slot || "document").replace(/_/g, " ").toLowerCase();
  return { label: `Uploaded ${slot}`, detail: doc?.fileName || null };
});
