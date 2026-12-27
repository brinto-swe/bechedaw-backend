import { Router } from "express";
import type { Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { orderSummary, type Order } from "./orders.js";
import { transactionId } from "./verification.js";

const orderQuery = pagination.extend({
  status: z.enum(["pending", "paid", "superseded"]).optional(),
  paymentStatus: z.enum(["unpaid", "paid"]).optional(),
});
const paymentQuery = pagination.extend({
  status: z.enum(["initializing", "ready", "reconciliation", "rejected", "released", "paid"]).optional(),
});

const orderProjection = {
  _id: 1, listingId: 1, listingTitle: 1, price: 1, status: 1, paymentStatus: 1, createdAt: 1, updatedAt: 1,
};

export function createAdminOrdersRouter(db: Db) {
  const router = Router();
  const orders = db.collection<Order>("orders");

  router.get("/", async (req, res) => {
    const query = orderQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid order query" });
      return;
    }
    const { page, limit, status, paymentStatus } = query.data;
    const filter = { ...(status && { status }), ...(paymentStatus && { paymentStatus }) };
    const [items, total] = await Promise.all([
      orders.find(filter, { projection: orderProjection })
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      orders.countDocuments(filter),
    ]);
    res.json({ items: items.map(orderSummary), page, limit, total });
  });

  router.get("/:id", async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid order ID" });
      return;
    }
    const order = await orders.findOne({ _id: id.data }, { projection: orderProjection });
    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    res.json(orderSummary(order));
  });
  return router;
}

// Count and paginate attempts, including earlier retries, rather than parent orders.
const attempts = [
  { $project: {
    price: 1,
    attempts: { $concatArrays: [
      { $ifNull: ["$checkoutHistory", []] },
      { $cond: [{ $ifNull: ["$checkout", false] }, ["$checkout"], []] },
    ] },
  } },
  { $unwind: "$attempts" },
  { $project: {
    _id: 0,
    orderId: { $toString: "$_id" },
    price: 1,
    transactionId: "$attempts.transactionId",
    status: "$attempts.state",
    startedAt: "$attempts.startedAt",
    verifiedAt: { $cond: [
      { $and: [
        { $eq: ["$attempts.state", "paid"] },
        { $eq: [{ $type: "$attempts.paidAt" }, "date"] },
        { $gt: ["$attempts.validationId", ""] },
      ] },
      "$attempts.paidAt",
      null,
    ] },
  } },
  { $set: { verified: { $ne: ["$verifiedAt", null] } } },
];

export function createAdminPaymentsRouter(db: Db) {
  const router = Router();
  const orders = db.collection<Order>("orders");

  router.get("/", async (req, res) => {
    const query = paymentQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid payment query" });
      return;
    }
    const { page, limit, status } = query.data;
    const result = await orders.aggregate([
      ...attempts,
      ...(status ? [{ $match: { status } }] : []),
      { $sort: { startedAt: -1, transactionId: -1 } },
      { $facet: {
        items: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        count: [{ $count: "total" }],
      } },
    ]).next();
    res.json({ items: result?.items ?? [], page, limit, total: result?.count[0]?.total ?? 0 });
  });

  router.get("/:id", async (req, res) => {
    const id = transactionId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid transaction ID" });
      return;
    }
    const payment = await orders.aggregate([
      { $match: { $or: [
        { "checkout.transactionId": id.data },
        { "checkoutHistory.transactionId": id.data },
      ] } },
      ...attempts,
      { $match: { transactionId: id.data } },
    ]).next();
    if (!payment) {
      res.status(404).json({ message: "Payment not found" });
      return;
    }
    res.json(payment);
  });
  return router;
}
