import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { reviews } from "./reviews.js";

const reviewInput = z.strictObject({
  rating: z.int().min(1).max(5),
  comment: z.string().trim().max(500),
});

export function createBuyerReviewRouter(db: Db) {
  const router = Router();
  const service = reviews(db);
  router.post("/:id/review", json({ limit: "8kb" }), async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid order ID" });
      return;
    }
    const input = reviewInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Provide a whole rating from 1 to 5 and a comment of up to 500 characters." });
      return;
    }
    const result = await service.create(new ObjectId(res.locals.user.id), id.data, input.data);
    if (result === "missing") {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    if (result === "ineligible") {
      res.status(409).json({ message: "Only orders with a verified payment can be reviewed." });
      return;
    }
    if (result === "duplicate") {
      res.status(409).json({ message: "You’ve already reviewed this order." });
      return;
    }
    res.status(201).json(result);
  });
  return router;
}

export function createSellerReviewsRouter(db: Db) {
  const router = Router();
  const service = reviews(db);
  router.get("/", async (req, res) => {
    const query = pagination.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid review query" });
      return;
    }
    const { page, limit } = query.data;
    res.json(await service.list(new ObjectId(res.locals.user.id), page, limit));
  });
  return router;
}
