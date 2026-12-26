import { MongoServerError, ObjectId, type Db } from "mongodb";
import type { CheckoutCustomer } from "./checkout-customer.js";
import { getApprovedListingForOrder } from "../listings/listings.js";
import { pendingUnpaid, type Checkout, type Order } from "./orders.js";
import type { CheckoutGateway, GatewayResult } from "./sslcommerz.js";

function existing(attempt: Checkout) {
  if (attempt.state === "ready") return { checkoutUrl: attempt.checkoutUrl };
  if (attempt.state === "paid" || attempt.state === "released") return "ineligible";
  return attempt.state;
}

export async function initiateCheckout(
  db: Db, buyerId: ObjectId, id: ObjectId, customer: CheckoutCustomer, gateway?: CheckoutGateway,
) {
  const orders = db.collection<Order>("orders");
  const owner = { _id: id, buyerId };
  const order = await orders.findOne(owner);
  if (!order) return "missing";
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") return "ineligible";
  const listing = await getApprovedListingForOrder(db, order.listingId);
  if (!listing || !listing.sellerId.equals(order.sellerId) || listing.sellerId.equals(buyerId)) {
    return "ineligible";
  }
  if (!gateway) return "disabled";
  if (order.checkout?.active) return existing(order.checkout);
  if (!Number.isFinite(order.price) || order.price < 10 || order.price > 500000) return "invalid-amount";

  const attempt = { transactionId: new ObjectId().toHexString(), startedAt: new Date() };
  const previous = order.checkout;
  // The partial unique index admits only one active attempt per listing.
  try {
    const reserved = await db.client.withSession((session) => session.withTransaction(async () => {
      const eligible = await db.collection("listings").findOne(
        { _id: order.listingId, sellerId: order.sellerId, status: "approved", sellerUnavailable: { $ne: true } },
        { session, projection: { _id: 1 } },
      );
      if (!eligible) return null;
      return orders.findOneAndUpdate(
        {
          ...owner,
          ...pendingUnpaid,
          "checkout.active": { $ne: true },
          "checkout.transactionId": previous?.transactionId ?? { $exists: false },
        },
        {
          $set: { checkout: { ...attempt, state: "initializing", active: true }, updatedAt: attempt.startedAt },
          // Keep the previous attempt alongside the new reservation without copying gateway credentials.
          ...(previous && { $push: { checkoutHistory: {
            transactionId: previous.transactionId, startedAt: previous.startedAt, state: previous.state,
          } } }),
        },
        { session },
      );
    }));
    if (!reserved) {
      const current = await orders.findOne(owner);
      return current?.checkout?.active ? existing(current.checkout) : "ineligible";
    }
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) return "reserved";
    throw error;
  }

  let result: GatewayResult;
  try {
    result = await gateway({
      transactionId: attempt.transactionId,
      price: order.price,
      listingTitle: order.listingTitle,
      customer,
    });
  } catch {
    result = { state: "reconciliation" };
  }

  const checkout: Checkout = result.state === "ready"
    ? { ...attempt, ...result, active: true }
    : result.state === "rejected"
      ? { ...attempt, state: "rejected", active: false }
      : { ...attempt, state: "reconciliation", active: true };
  const saved = await orders.updateOne(
    { ...owner, "checkout.transactionId": attempt.transactionId, "checkout.state": "initializing" },
    { $set: { checkout, updatedAt: new Date() } },
  );
  if (!saved.matchedCount) return "reconciliation";
  return existing(checkout);
}
