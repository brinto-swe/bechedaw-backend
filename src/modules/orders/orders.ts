import { MongoServerError, ObjectId, type Db, type WithId } from "mongodb";
import { getApprovedListingForOrder } from "../listings/listings.js";

export const pendingUnpaid = { status: "pending", paymentStatus: "unpaid" } as const;
const newestFirst = { createdAt: -1, _id: -1 } as const;

type Attempt = {
  transactionId: string;
  startedAt: Date;
  sessionKey?: string;
  checkoutUrl?: string;
};

export type Checkout = Attempt & (
  | { state: "initializing" | "reconciliation"; active: true }
  | { state: "ready"; active: true; sessionKey: string; checkoutUrl: string }
  | { state: "rejected" | "released"; active: false }
  | { state: "paid"; active: false; paidAt: Date; validationId: string }
);

export type Order = (typeof pendingUnpaid | { status: "paid"; paymentStatus: "paid" }) & {
  checkout?: Checkout;
  buyerId: ObjectId;
  sellerId: ObjectId;
  listingId: ObjectId;
  listingTitle: string;
  price: number;
  createdAt: Date;
  updatedAt: Date;
};

export async function ensureOrderIndexes(db: Db) {
  await db.collection<Order>("orders").createIndexes([
    { key: { buyerId: 1, listingId: 1 }, unique: true, partialFilterExpression: pendingUnpaid },
    { key: { buyerId: 1, ...newestFirst } },
    { key: { listingId: 1 }, unique: true, partialFilterExpression: { "checkout.active": true } },
    { key: { "checkout.transactionId": 1 }, unique: true, sparse: true },
  ]);
}

function orderView(order: WithId<Order>) {
  return {
    id: order._id.toHexString(),
    buyerId: order.buyerId.toHexString(),
    sellerId: order.sellerId.toHexString(),
    listingId: order.listingId.toHexString(),
    listingTitle: order.listingTitle,
    price: order.price,
    status: order.status,
    paymentStatus: order.paymentStatus,
    checkoutState: order.checkout?.state ?? null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export function buyerOrders(db: Db) {
  const orders = db.collection<Order>("orders");

  async function create(buyerId: ObjectId, listingId: ObjectId) {
    const listing = await getApprovedListingForOrder(db, listingId);
    if (!listing) return "missing";
    if (listing.sellerId.equals(buyerId)) return "self-purchase";

    const filter = { buyerId, listingId, ...pendingUnpaid };
    const now = new Date();
    try {
      const result = await orders.findOneAndUpdate(
        filter,
        { $setOnInsert: {
          sellerId: listing.sellerId,
          listingTitle: listing.title,
          price: listing.price,
          createdAt: now,
          updatedAt: now,
        } },
        { upsert: true, returnDocument: "after", includeResultMetadata: true },
      );
      if (!result.value) throw new Error("Order was not saved.");
      return { created: Boolean(result.lastErrorObject?.upserted), order: orderView(result.value) };
    } catch (error) {
      // Concurrent upserts can race on the partial unique index.
      if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
      const existing = await orders.findOne(filter);
      if (!existing) throw error;
      return { created: false, order: orderView(existing) };
    }
  }

  async function list(buyerId: ObjectId, page: number, limit: number) {
    const filter = { buyerId };
    const [items, total] = await Promise.all([
      orders.find(filter).sort(newestFirst).skip((page - 1) * limit).limit(limit).toArray(),
      orders.countDocuments(filter),
    ]);
    return { items: items.map(orderView), page, limit, total };
  }

  async function get(buyerId: ObjectId, id: ObjectId) {
    const order = await orders.findOne({ _id: id, buyerId });
    return order && orderView(order);
  }

  return { create, list, get };
}
