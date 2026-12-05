/**
 * Delivered without the POD: the order becomes "POD Pending" (still open, Appointment desk
 * "Delivered · POD pending" list) and becomes Delivered only when the POD is uploaded.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "../src/lib/db";
import { createSession } from "../src/lib/auth";
import { POST as deliverRoute } from "../src/app/api/orders/[id]/deliver/route";
import { GET as listRoute } from "../src/app/api/orders/route";
import { GET as statsRoute } from "../src/app/api/dashboard/stats/route";
import {
  isPodPendingOrder,
  isOnAppointmentDesk,
  isDeliveredOrder,
  isClosedOrder,
  isOnBookingDesk,
  isOnUpcomingDesk,
  getKanbanStage,
  evaluateStatusPatch,
} from "../src/lib/order-filters";
import { getPodRecord } from "../src/lib/pod";
import { getDeskDateConfig } from "../src/components/toolbar/FilterToolbar";
import { parseUrlViewState } from "../src/lib/url-view-state";

const RO = `TEST-PODPEND-${Date.now()}`;

describe("POD Pending: pure rules", () => {
  const podPending = { status: "POD Pending", courierStatus: "In Transit", pickupDone: true };
  it("stays open on the Appointment desk, never Delivered / closed / back on the earlier desks", () => {
    assert.equal(isPodPendingOrder(podPending), true);
    assert.equal(isOnAppointmentDesk(podPending), true);
    assert.equal(isDeliveredOrder(podPending), false);
    assert.equal(isClosedOrder(podPending), false);
    assert.equal(isOnBookingDesk({ ...podPending, boxesPacked: true }), false);
    assert.equal(isOnUpcomingDesk({ ...podPending, pickupDone: false, courierStatus: null }), false);
    assert.equal(getKanbanStage({ ...podPending, pickupDone: false, courierStatus: null }), "in_transit");
  });
  it("cannot be set by a plain status edit", () => {
    const r = evaluateStatusPatch({ status: "In Transit" }, { status: "POD Pending" });
    assert.equal(r.ok, false);
  });
  it("its list works on the delivery date, and the URL keeps the list", () => {
    assert.equal(getDeskDateConfig("appointment", "pod_pending").basis, "delivery date");
    assert.equal(parseUrlViewState(new URLSearchParams("view=appointment&appt=pod_pending")).appt, "pod_pending");
  });
});

describe("POD Pending: end to end", () => {
  let token = "";
  let orderId = "";
  const ctx = () => ({ params: Promise.resolve({ id: orderId }) });
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const deliverReq = (file?: File, extra: Record<string, string> = {}) => {
    const fd = new FormData();
    if (file) fd.append("file", file);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return new NextRequest(`http://localhost:3001/api/orders/${orderId}/deliver`, { method: "POST", body: fd, headers: auth() });
  };
  const list = async (appt: string) => {
    const res = await listRoute(
      new NextRequest(`http://localhost:3001/api/orders?tab=appointment&appt=${appt}&search=${RO}&pageSize=50`, { headers: auth() })
    );
    return ((await res.json()).orders as Array<{ id: string }>).map((o) => o.id);
  };

  before(async (t) => {
    const admin = await db.user.findFirst({ where: { globalPermissions: { has: "users.manage" }, isActive: true } });
    assert(admin, "an active admin user must exist in the shared DB");
    token = await createSession(admin.id);
    const order = await db.consignmentOrder.create({
      data: { roPoNumber: RO, channel: "SWIGGY", status: "In Transit", courierStatus: "In Transit", pickupDone: true },
    });
    orderId = order.id;
  });

  after(async () => {
    await db.orderDocument.deleteMany({ where: { roPoNumber: RO } });
    await db.orderStatusHistory.deleteMany({ where: { orderId } });
    await db.auditLog.deleteMany({ where: { orderId } });
    await db.consignmentOrder.deleteMany({ where: { roPoNumber: RO } });
  });

  it("1. Mark delivered without a POD -> POD Pending, delivery date recorded, moved to the POD pending list", async () => {
    assert.deepEqual(await list("no_slip"), [orderId]);
    const res = await deliverRoute(deliverReq(undefined, { deliveryDate: "2026-12-04" }), ctx());
    assert.equal(res.status, 200);
    const ord = await db.consignmentOrder.findUniqueOrThrow({ where: { id: orderId } });
    assert.equal(ord.status, "POD Pending");
    assert.equal(ord.courierStatus, "In Transit", "not Delivered yet");
    assert.ok(ord.deliveryDate);
    assert.equal(getPodRecord(ord.customData), null);
    const hist = await db.orderStatusHistory.findFirst({ where: { orderId, toStatus: "POD Pending" } });
    assert.ok(hist);
    assert.deepEqual(await list("pod_pending"), [orderId]);
    assert.deepEqual(await list("no_slip"), []);
    assert.deepEqual(await list("booked"), []);
  });

  it("2. the stats count it", async () => {
    const res = await statsRoute(new NextRequest("http://localhost:3001/api/dashboard/stats?tab=appointment", { headers: auth() }));
    const { stats } = await res.json();
    assert.ok(stats.appointmentPodPendingCount >= 1);
  });

  it("3. marking it again without the POD is refused", async () => {
    const res = await deliverRoute(deliverReq(), ctx());
    assert.equal(res.status, 409);
    assert.equal((await res.json()).code, "POD_PENDING");
  });

  it("4. uploading the POD makes it Delivered and keeps the delivery date", async () => {
    const before = await db.consignmentOrder.findUniqueOrThrow({ where: { id: orderId } });
    const pdf = new File(["%PDF-1.4 test"], "pod.pdf", { type: "application/pdf" });
    const res = await deliverRoute(deliverReq(pdf), ctx());
    assert.equal(res.status, 200);
    const ord = await db.consignmentOrder.findUniqueOrThrow({ where: { id: orderId } });
    assert.equal(ord.status, "Delivered");
    assert.equal(ord.courierStatus, "Delivered");
    assert.equal(ord.grnStatus, "Awaiting GRN");
    assert.ok(getPodRecord(ord.customData));
    assert.equal((ord.customData as any).podPending, undefined);
    assert.equal(ord.deliveryDate?.toISOString(), before.deliveryDate?.toISOString());
    assert.deepEqual(await list("pod_pending"), []);
  });
});
