import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { adminListings, listingStatuses } from "./listings.js";

const listQuery = pagination.extend({ status: z.enum(listingStatuses).optional() });
const moderationInput = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("approve") }),
  z.strictObject({ decision: z.literal("reject"), reason: z.string().trim().min(1).max(300) }),
]);

export function createAdminListingsRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = adminListings(db);

  router.get("/", async (req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid listing query" });
      return;
    }
    const { page, limit, status } = query.data;
    res.json(await service.list(page, limit, status));
  });

  router.get("/:id", async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid listing ID" });
      return;
    }
    const listing = await service.get(id.data);
    if (!listing) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    res.json(listing);
  });

  router.patch("/:id/moderation", json({ limit: "8kb" }), async (req, res) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid listing ID" });
      return;
    }
    const input = moderationInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Use approve or reject. Rejection requires a reason of 1–300 characters." });
      return;
    }
    const listing = await service.moderate(id.data, new ObjectId(res.locals.user.id), input.data);
    if (!listing) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    if (listing === "conflict") {
      res.status(409).json({ message: "This listing already has a different moderation decision." });
      return;
    }
    res.json(listing);
  });

  return router;
}
