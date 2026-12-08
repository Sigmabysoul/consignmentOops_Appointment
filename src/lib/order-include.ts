import { ORDER_ITEMS_ORDER_BY } from "./order-item-order";

/** Relations the orders list loads; shared with the local planner so both read cartons the same way. */
export const ORDER_LIST_INCLUDE = {
  client: {
    select: {
      id: true,
      name: true,
      code: true,
      city: true,
      address: true,
    },
  },
  items: {
    orderBy: ORDER_ITEMS_ORDER_BY,
    select: {
      id: true,
      itemName: true,
      totalQty: true,
      boxCount: true,
      lengthCm: true,
      widthCm: true,
      heightCm: true,
      weightKg: true,
      remainderQty: true,
      remainderLengthCm: true,
      remainderWidthCm: true,
      remainderHeightCm: true,
      remainderWeightKg: true,
      boxDimensions: true,
    },
  },
  auditLogs: {
    orderBy: { timestamp: "desc" as const },
    take: 1,
    select: { userName: true, timestamp: true },
  },
  documents: { select: { docType: true } },
  statusHistory: {
    orderBy: { timestamp: "desc" as const },
    take: 1,
    select: { userName: true, timestamp: true },
  },
};
