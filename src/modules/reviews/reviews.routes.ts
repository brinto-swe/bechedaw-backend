import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { adminReviews, reviewHighlights, reviews, reviewStatuses } from "./reviews.js";

const reviewInput = z.strictObject({
  rating: z.int().min(1).max(5),
  comment: z.string().trim().max(500),
  publicConsent: z.boolean().default(false),
});
const withdrawal = z.strictObject({ publicConsent: z.literal(false) });

const adminQuery = pagination.extend({
  rating: z.string().regex(/^[1-5]$/).transform(Number).optional(),
  status: z.enum(reviewStatuses).optional(),
});
const moderationInput = z.strictObject({ decision: z.enum(["approve", "hide"]) });

export function createPublicReviewsRouter(db: Db) {
  const router = Router();
  router.get("/highlights", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await reviewHighlights(db));
  });
  return router;
}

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
      res.status(400).json({ message: "Use a whole rating from 1 to 5, a comment of up to 500 characters, and a boolean consent choice." });
      return;
    }
    const result = await service.create(new ObjectId(res.locals.user.id), id.data, input.data);
    if (result === "missing") {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    if (result === "ineligible") {
      res.status(409).json({ message: "Only delivered orders with a verified payment can be reviewed." });
      return;
    }
    if (result === "duplicate") {
      res.status(409).json({ message: "You’ve already reviewed this order." });
      return;
    }
    res.status(201).json(result);
  });
  router.patch("/:id/review/consent", json({ limit: "8kb" }), async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success || !withdrawal.safeParse(req.body).success) {
      res.status(400).json({ message: "Provide a valid order ID and set publicConsent to false." });
      return;
    }
    const review = await service.withdrawConsent(new ObjectId(res.locals.user.id), id.data);
    if (!review) {
      res.status(404).json({ message: "Review not found" });
      return;
    }
    res.json(review);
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

export function createAdminReviewsRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = adminReviews(db);

  router.get("/", async (req, res) => {
    const query = adminQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid review query" });
      return;
    }
    const { page, limit, rating, status } = query.data;
    res.json(await service.list(page, limit, rating, status));
  });

  router.get("/:id", async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid review ID" });
      return;
    }
    const review = await service.get(id.data);
    if (!review) {
      res.status(404).json({ message: "Review not found" });
      return;
    }
    res.json(review);
  });

  router.patch("/:id/moderation", json({ limit: "8kb" }), async (req, res) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid review ID" });
      return;
    }
    const input = moderationInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Choose approve or hide." });
      return;
    }
    const review = await service.moderate(id.data, new ObjectId(res.locals.user.id), input.data.decision);
    if (!review) {
      res.status(404).json({ message: "Review not found" });
      return;
    }
    res.json(review);
  });
  return router;
}
