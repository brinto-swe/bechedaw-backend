import type { RequestHandler } from "express";
import { ObjectId, type Db, type Filter } from "mongodb";
import { objectId } from "../../validation.js";
import { fulfillmentView, verifiedPaid, type Order } from "./orders.js";

export function fulfillmentAction(db: Db, frontendOrigin: string, action: "ship" | "deliver"): RequestHandler {
  const orders = db.collection<Order>("orders");
  const shipping = action === "ship";
  const target = shipping ? "shipped" : "delivered";
  return async (req, res) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid order ID" });
      return;
    }
    const actor = new ObjectId(res.locals.user.id);
    const owner = { _id: id.data, ...(shipping ? { sellerId: actor } : { buyerId: actor }) };
    const eligible: Filter<Order> = {
      ...owner,
      ...verifiedPaid,
      "checkout.paidAt": { $type: "date" },
      "checkout.validationId": /\S/,
      ...(shipping
        ? { $or: [{ fulfillmentStatus: "confirmed" }, { fulfillmentStatus: { $exists: false } }] }
        : { fulfillmentStatus: "shipped" }),
    };
    const now = new Date();
    const updated = await orders.findOneAndUpdate(eligible, {
      $set: { fulfillmentStatus: target, updatedAt: now, ...(shipping ? { shippedAt: now } : { deliveredAt: now }) },
    }, { returnDocument: "after" });

    // A retry reads the winning update without replacing its timestamp.
    const order = updated ?? await orders.findOne(owner);
    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    const view = fulfillmentView(order);
    if (view.fulfillmentStatus !== target) {
      res.status(409).json({ message: shipping
        ? "Only confirmed, verified paid orders can be shipped."
        : "Only shipped, verified paid orders can be marked delivered." });
      return;
    }
    res.json(view);
  };
}
