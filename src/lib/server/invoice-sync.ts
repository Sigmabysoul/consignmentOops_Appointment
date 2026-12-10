import { db } from "@/lib/db";
import { DOCUMENT_SLOTS } from "@/lib/order-documents";
import { invoicePoMismatch, readTaxInvoiceText, looksLikeTaxInvoice } from "@/lib/tax-invoice-reader";
import { pdfToLayoutText } from "@/lib/server/pdf-text";
import { orderValueEstimateOf, readDocumentTotal, totalFromParsedItems, type OrderValueEstimate } from "@/lib/order-value-reader";

/**
 * Tax invoices can be uploaded in either app. This app reads the invoice total into
 * customData.invoice when it uploads one, but an invoice uploaded in the main consignment app is
 * only stored as an OrderDocument (+ DocumentBlob) in the shared database — so the booking desk
 * kept asking for it again. syncInvoiceFromDocuments reads the newest stored invoice once and
 * saves its total, so an invoice uploaded anywhere fills the booking desk.
 *
 * Each document is read at most once: a failed read is remembered in customData.invoiceReadAttempt
 * so opening the order again does not re-run pdftotext.
 */

export interface InvoiceSyncResult {
  value: number | null;
  number: string | null;
  fileName: string | null;
  /** Why the newest stored invoice could not be used (null when it was read, or none exists). */
  problem: string | null;
}

const INVOICE_DOC_TYPES = DOCUMENT_SLOTS.find((s) => s.slot === "TAX_INVOICE")!.docTypes;

function fromCustom(inv: any): InvoiceSyncResult | null {
  if (!inv || typeof inv.value !== "number" || !(inv.value > 0)) return null;
  return {
    value: Number(inv.value.toFixed(2)),
    number: typeof inv.number === "string" ? inv.number : null,
    fileName: typeof inv.fileName === "string" ? inv.fileName : null,
    problem: null,
  };
}

export async function syncInvoiceFromDocuments(orderId: string): Promise<InvoiceSyncResult | null> {
  const order = await db.consignmentOrder.findUnique({
    where: { id: orderId },
    select: { id: true, roPoNumber: true, channel: true, customData: true, invoiceNo: true },
  });
  if (!order) return null;
  const custom = ((order.customData as Record<string, any> | null) || {}) as Record<string, any>;
  const current = fromCustom(custom.invoice);

  // The invoice may have been uploaded against a sibling row of the same RO (multi-product orders).
  const newest = await db.orderDocument.findFirst({
    where: {
      docType: { in: INVOICE_DOC_TYPES },
      OR: [{ orderId }, { orderId: null, roPoNumber: order.roPoNumber, channel: order.channel }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, fileName: true, mimeType: true, blob: { select: { data: true } } },
  });

  // Nothing newer than what was already read (or no invoice at all).
  if (!newest) return current;
  if (current && custom.invoice?.documentId === newest.id) return current;
  // A manually-read value with no documentId came from this app's own upload path: keep it.
  if (current && !custom.invoice?.documentId) return current;
  const attempt = custom.invoiceReadAttempt;
  if (attempt?.documentId === newest.id) {
    return current ?? { value: null, number: null, fileName: newest.fileName, problem: attempt.problem || null };
  }

  const isPdf = newest.fileName.toLowerCase().endsWith(".pdf") || newest.mimeType === "application/pdf";
  const buffer = newest.blob?.data ? Buffer.from(newest.blob.data) : null;
  const text = isPdf && buffer ? await pdfToLayoutText(buffer) : null;
  const read = text ? readTaxInvoiceText(text) : null;

  let problem: string | null = null;
  if (!buffer) problem = "The tax invoice file is stored only in the main app, so its value could not be read here. Upload it again.";
  else if (!isPdf) problem = "The tax invoice is an image, so its value could not be read. Upload the PDF invoice.";
  else if (!read) problem = "No text could be read from the tax invoice PDF (it may be a scan).";
  else if (read.invoiceValue === null && text && !looksLikeTaxInvoice(text)) problem = "The uploaded tax invoice does not look like a tax invoice.";
  else if (invoicePoMismatch(read, order.roPoNumber)) problem = `The uploaded invoice is for PO ${read.poNumber}, not ${order.roPoNumber}, so its value was not used.`;
  else if (read.invoiceValue === null) problem = "The invoice total could not be found in the uploaded tax invoice.";

  if (problem || !read || read.invoiceValue === null) {
    await db.consignmentOrder.update({
      where: { id: orderId },
      data: { customData: { ...custom, invoiceReadAttempt: { documentId: newest.id, problem, at: new Date().toISOString() } } },
    });
    return current ?? { value: null, number: null, fileName: newest.fileName, problem };
  }

  const { invoiceReadAttempt: _drop, ...rest } = custom;
  // Fill the order's invoice number from the invoice, but never overwrite one already entered.
  const fillInvoiceNo = !order.invoiceNo?.trim() && read.invoiceNumber ? read.invoiceNumber.trim() : null;
  await db.$transaction([
    db.consignmentOrder.update({
      where: { id: orderId },
      data: {
        ...(fillInvoiceNo ? { invoiceNo: fillInvoiceNo } : {}),
        customData: {
          ...rest,
          invoice: {
            value: read.invoiceValue,
            number: read.invoiceNumber,
            poNumber: read.poNumber,
            ewayBillNumber: read.ewayBillNumber,
            documentId: newest.id,
            fileName: newest.fileName,
            readAt: new Date().toISOString(),
            readBy: "System (invoice uploaded in main app)",
          },
        },
      },
    }),
    db.auditLog.create({
      data: {
        orderId,
        userId: null,
        userName: "System",
        userRole: null,
        action: "UPDATE",
        fieldChanged: "invoiceValue",
        oldValue: current ? String(current.value) : "(none)",
        newValue: String(read.invoiceValue),
        metadata: { app: "Appointment Management", source: "stored tax invoice", documentId: newest.id, fileName: newest.fileName },
      },
    }),
  ]);
  return { value: read.invoiceValue, number: read.invoiceNumber, fileName: newest.fileName, problem: null };
}

/**
 * Before a tax invoice exists: the order value from the RO / PO (or a delivery challan), so the
 * logistics team can compare courier rates without waiting for the invoice. Kept apart from the
 * invoice in customData.orderValueEstimate and always shown as "from RO / PO", never as the
 * invoice value; carrier bookings still need the tax invoice.
 *
 * Reads the newest such document once (customData.orderValueReadAttempt remembers a failure):
 * the total printed on it, else Σ qty × landing rate of the lines the main app parsed from it.
 */
const VALUE_SOURCES: { docType: string; label: string }[] = [
  { docType: "RO_PO", label: "RO / PO" },
  { docType: "DELIVERY_CHALLAN", label: "Delivery challan" },
];

export async function syncOrderValueEstimate(orderId: string): Promise<OrderValueEstimate | null> {
  const order = await db.consignmentOrder.findUnique({
    where: { id: orderId },
    select: { id: true, roPoNumber: true, channel: true, customData: true },
  });
  if (!order) return null;
  const custom = ((order.customData as Record<string, any> | null) || {}) as Record<string, any>;
  if (fromCustom(custom.invoice)) return null; // the tax invoice is the value
  const current = orderValueEstimateOf(order);

  for (const source of VALUE_SOURCES) {
    const doc = await db.orderDocument.findFirst({
      where: {
        docType: source.docType,
        OR: [{ orderId }, { orderId: null, roPoNumber: order.roPoNumber, channel: order.channel }],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, fileName: true, mimeType: true, extractedData: true, blob: { select: { data: true } } },
    });
    if (!doc) continue;
    if (current?.documentId === doc.id) return current;
    if (custom.orderValueReadAttempt?.documentId === doc.id) continue;

    const isPdf = doc.fileName.toLowerCase().endsWith(".pdf") || doc.mimeType === "application/pdf";
    const text = isPdf && doc.blob?.data ? await pdfToLayoutText(Buffer.from(doc.blob.data)) : null;
    const printed = text ? readDocumentTotal(text) : null;
    const fromLines = printed ? null : totalFromParsedItems((doc.extractedData as any)?.items);
    const value = printed?.value ?? fromLines;

    const fresh = await db.consignmentOrder.findUnique({ where: { id: orderId }, select: { customData: true } });
    const freshCustom = ((fresh?.customData as Record<string, any> | null) || {}) as Record<string, any>;
    if (!value) {
      await db.consignmentOrder.update({
        where: { id: orderId },
        data: { customData: { ...freshCustom, orderValueReadAttempt: { documentId: doc.id, at: new Date().toISOString() } } },
      });
      continue;
    }
    const estimate: OrderValueEstimate = {
      value,
      sourceLabel: source.label,
      basis: printed ? printed.label : "line items",
      documentId: doc.id,
      fileName: doc.fileName,
      readAt: new Date().toISOString(),
    };
    const { orderValueReadAttempt: _drop, ...rest } = freshCustom;
    await db.consignmentOrder.update({ where: { id: orderId }, data: { customData: { ...rest, orderValueEstimate: { ...estimate } as Record<string, any> } } });
    return estimate;
  }
  return current;
}
