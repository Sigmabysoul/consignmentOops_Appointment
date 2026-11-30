import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

// Development seed only. It resets passwords, so it refuses anything but a local database.
function assertLocalDatabase(): void {
  const url = process.env.DATABASE_URL || "";
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error("DATABASE_URL is not a valid URL.");
  }
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
  if (process.env.NODE_ENV === "production" || (!local && process.env.ALLOW_NONLOCAL_SEED !== "true")) {
    throw new Error(`Refusing to seed non-local database host "${host}". This seed is for development only.`);
  }
}

// Permission keys from consignment/src/config/permissions.catalog.ts (the "Dispatch & logistics" template).
const LOGISTICS_ACTIONS = ["order.view", "logistics.desk", "courier.book", "delivery.mark", "tracking.manage"];

async function grantLogistics(userId: string): Promise<void> {
  const platforms = await prisma.platform.findMany({ select: { code: true } });
  for (const { code } of platforms) {
    await prisma.channelPermission.upsert({
      where: { userId_channel: { userId, channel: code } },
      update: { actions: LOGISTICS_ACTIONS },
      create: { userId, channel: code, actions: LOGISTICS_ACTIONS },
    });
  }
}

async function main() {
  assertLocalDatabase();
  console.log("🌱 Seeding appointment & consignment database (development)...");
  console.log("   Platforms must already exist: run `npm run db:init` in the Consignment app first.");

  // 1. Password Hashes
  const adminHash = await bcrypt.hash("admin123", 10);
  const iqbalHash = await bcrypt.hash("iqbal123", 10);
  const dispatchHash = await bcrypt.hash("dispatch123", 10);

  // 2. Users — access comes from permissions, never from names.
  const admin = await prisma.user.upsert({
    where: { username: "admin" },
    update: { passwordHash: adminHash, globalPermissions: ["users.manage"] },
    create: {
      username: "admin",
      name: "System Administrator",
      passwordHash: adminHash,
      globalPermissions: ["users.manage"],
      department: "Management",
    },
  });

  const iqbal = await prisma.user.upsert({
    where: { username: "iqbal" },
    update: { passwordHash: iqbalHash },
    create: {
      username: "iqbal",
      name: "Mohammad Iqbal",
      passwordHash: iqbalHash,
      department: "Logistics",
    },
  });

  const dispatch = await prisma.user.upsert({
    where: { username: "dispatch" },
    update: { passwordHash: dispatchHash },
    create: {
      username: "dispatch",
      name: "Logistics & Dispatch Desk",
      passwordHash: dispatchHash,
      department: "Dispatch",
    },
  });

  for (const u of [admin, iqbal, dispatch]) await grantLogistics(u.id);

  console.log("👤 Created users: admin, iqbal, dispatch");

  // 3. Courier presets are NOT seeded here. The CourierPreset table is shared with the
  // Consignment app, which owns it (src/config/couriers.config.ts + `npm run db:init`
  // there). Seeding a second list from this app is what left "Local" missing.

  // 4. Sample Consignment Orders with Box Dimensions & Pickup Data
  const existingOrders = await prisma.consignmentOrder.count();
  if (existingOrders === 0) {
    const today = new Date();
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    await prisma.consignmentOrder.create({
      data: {
        roPoNumber: "PO-SWIGGY-BLR-101",
        channel: "SWIGGY",
        warehouseName: "Swiggy Instamart Mother Hub - Bangalore East",
        status: "Pending",
        courierStatus: "Pending",
        boxCount: 3,
        lengthCm: 23,
        widthCm: 40,
        heightCm: 25,
        weightKg: 12.5,
        remainderQty: 1,
        remainderLengthCm: 15,
        remainderWidthCm: 20,
        remainderHeightCm: 10,
        remainderWeightKg: 3.5,
        pickupDone: false,
        pickupDate: today,
        courierPartner: "Delhivery One",
        invoiceNo: "INV-2026-001",
      },
    });

    await prisma.consignmentOrder.create({
      data: {
        roPoNumber: "PO-BLINKIT-DEL-204",
        channel: "BLINKIT",
        warehouseName: "Blinkit Central Dark Store - Gurugram Hub 3",
        status: "In Transit",
        courierStatus: "In Transit",
        trackingId: "CN-DELH-98765432",
        appointmentId: "APPT-BLK-771",
        appointmentDate: tomorrow,
        appointmentSlot: "10:00 AM - 01:00 PM",
        boxCount: 5,
        lengthCm: 30,
        widthCm: 50,
        heightCm: 35,
        weightKg: 22.0,
        pickupDone: true,
        pickupDate: today,
        courierPartner: "Ekart Logistics",
        invoiceNo: "INV-2026-002",
      },
    });

    await prisma.consignmentOrder.create({
      data: {
        roPoNumber: "PO-FLIPKART-BOM-309",
        channel: "FLIPKART",
        warehouseName: "Flipkart Grocery FC - Bhiwandi West",
        status: "Delivered",
        courierStatus: "Delivered",
        trackingId: "CN-OML-55443322",
        deliveryDate: today,
        appointmentDate: today,
        appointmentSlot: "02:00 PM - 05:00 PM",
        boxCount: 4,
        lengthCm: 25,
        widthCm: 45,
        heightCm: 30,
        weightKg: 18.0,
        pickupDone: true,
        courierPartner: "OM Logistics",
        invoiceNo: "INV-2026-003",
      },
    });

    await prisma.consignmentOrder.create({
      data: {
        roPoNumber: "PO-AMAZON-HYD-412",
        channel: "AMAZON",
        warehouseName: "Amazon HYD8 Fulfillment Center",
        status: "GRN Issue",
        courierStatus: "GRN Issue",
        grnStatus: "GRN Issue",
        grnReport: "Shortage of 2 cartons reported at dock gate 3",
        trackingId: "CN-SMARTR-112233",
        appointmentDate: today,
        boxCount: 2,
        lengthCm: 20,
        widthCm: 35,
        heightCm: 20,
        weightKg: 8.5,
        pickupDone: true,
        courierPartner: "Local",
        invoiceNo: "INV-2026-004",
      },
    });

    console.log("📦 Created sample consignment orders with box dimensions & pickup data");
  }

  console.log("✅ Seeding complete!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
