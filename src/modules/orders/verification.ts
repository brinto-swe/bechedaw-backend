import { type Db, type WithId } from "mongodb";
import { z } from "zod";
import { pendingUnpaid, type Order } from "./orders.js";
import type { VerificationGateway } from "./sslcommerz.js";

export const transactionId = z.string().regex(/^[a-f0-9]{24}$/);
const validationId = z.string().trim().min(1).max(50);
export const notification = z.object({
  tran_id: transactionId,
  val_id: z.string().trim().max(50).optional(),
  amount: z.string().optional(),
  currency: z.string().optional(),
  currency_type: z.string().optional(),
  currency_amount: z.string().optional(),
});

const transaction = z.object({
  tran_id: z.string(),
  status: z.string(),
  val_id: z.string().optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  currency: z.string().optional(),
  currency_type: z.string().optional(),
  currency_amount: z.union([z.string(), z.number()]).optional(),
  risk_level: z.union([z.string(), z.number()]).optional(),
});
const queryResult = z.object({
  APIConnect: z.literal("DONE"),
  element: z.array(transaction).min(1),
  no_of_trans_found: z.coerce.number().int().optional(),
});
type Transaction = z.infer<typeof transaction>;
type Notification = z.infer<typeof notification>;
type Decision = "review" | "released" | { validationId: string };

function matchesAmount(amount: string | number, price: number) {
  const value = String(amount);
  return /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) === price;
}

function matchesMoney(record: Partial<Transaction>, price: number) {
  return (record.amount === undefined || matchesAmount(record.amount, price)) &&
    (record.currency_amount === undefined || matchesAmount(record.currency_amount, price)) &&
    (record.currency === undefined || record.currency === "BDT") &&
    (record.currency_type === undefined || record.currency_type === "BDT");
}

function successful(record: Transaction) {
  return record.status === "VALID" || record.status === "VALIDATED";
}

async function validate(
  gateway: VerificationGateway, order: WithId<Order>, id: string, valId: string,
): Promise<Decision> {
  const result = transaction.safeParse(await gateway.validate(valId));
  if (!result.success) return "review";
  const record = result.data;
  if (!successful(record) || record.tran_id !== id || (record.val_id && record.val_id !== valId) ||
    record.amount === undefined || (record.currency ?? record.currency_type) !== "BDT" ||
    !matchesMoney(record, order.price) || String(record.risk_level) !== "0") return "review";
  return { validationId: valId };
}

async function query(gateway: VerificationGateway, order: WithId<Order>, id: string): Promise<Decision> {
  const result = queryResult.safeParse(await gateway.query(id));
  if (!result.success) return "review";
  const { element, no_of_trans_found } = result.data;
  if (no_of_trans_found !== undefined && no_of_trans_found !== element.length) return "review";
  if (element.some((row) => row.tran_id !== id || !matchesMoney(row, order.price) ||
    (row.risk_level !== undefined && String(row.risk_level) !== "0"))) return "review";
  const unresolved = element.filter((row) => !["FAILED", "CANCELLED", "EXPIRED"].includes(row.status));
  if (!unresolved.length) return "released";
  if (unresolved.length !== 1 || !successful(unresolved[0])) return "review";
  const valId = validationId.safeParse(unresolved[0].val_id);
  return valId.success ? validate(gateway, order, id, valId.data) : "review";
}

export async function verifyPayment(
  db: Db, gateway: VerificationGateway, id: string, incoming?: Notification, queryOnly = false,
) {
  const orders = db.collection<Order>("orders");
  const filter = { "checkout.transactionId": id };
  const order = await orders.findOne(filter);
  if (!order?.checkout) return "missing";
  if (order.paymentStatus === "paid") return "paid";
  if (!order.checkout.active) return "released";

  let decision: Decision = "review";
  try {
    if (!incoming || matchesMoney(incoming, order.price)) {
      decision = incoming?.val_id && !queryOnly
        ? await validate(gateway, order, id, incoming.val_id)
        : await query(gateway, order, id);
    }
  } catch {
    // Network and parsing failures leave the reservation intact.
  }

  const active = { ...filter, _id: order._id, ...pendingUnpaid, "checkout.active": true };
  const now = new Date();
  if (typeof decision === "string") {
    const release = decision === "released";
    const update = await orders.updateOne(active, { $set: {
      "checkout.state": release ? "released" : "reconciliation",
      "checkout.active": !release,
      updatedAt: now,
    } });
    if (update.matchedCount) return decision;
  } else {
    const paid = await db.client.withSession((session) => session.withTransaction(async () => {
      const updated = await orders.updateOne(active, { $set: {
        status: "paid",
        paymentStatus: "paid",
        fulfillmentStatus: "confirmed",
        "checkout.state": "paid",
        "checkout.active": false,
        "checkout.paidAt": now,
        "checkout.validationId": decision.validationId,
        updatedAt: now,
      } }, { session });
      if (!updated.matchedCount) return false;
      const sold = await db.collection("listings").updateOne(
        { _id: order.listingId, status: "approved", sellerId: order.sellerId },
        { $set: { status: "sold", isFeatured: false, updatedAt: now } },
        { session },
      );
      if (!sold.matchedCount) throw new Error("Listing settlement failed");
      return true;
    }));
    if (paid) return "paid";
  }
  const current = await orders.findOne(filter);
  return current?.paymentStatus === "paid" ? "paid" : current?.checkout?.active ? "review" : "released";
}
