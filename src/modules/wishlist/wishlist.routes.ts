import { Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { objectId, pagination } from "../../validation.js";
import { buyerWishlist } from "./wishlist.js";

export function createBuyerWishlistRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = buyerWishlist(db);

  router.get("/", async (req, res) => {
    const query = pagination.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid wishlist query" });
      return;
    }
    const { page, limit } = query.data;
    res.json(await service.list(new ObjectId(res.locals.user.id), page, limit));
  });

  router.use("/:listingId", (req, res, next) => {
    const origin = req.get("origin");
    if (req.method !== "GET" && origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    const id = objectId.safeParse(req.params.listingId);
    if (!id.success) {
      res.status(400).json({ message: "Invalid listing ID" });
      return;
    }
    res.locals.listingId = id.data;
    next();
  });

  router.get("/:listingId", async (_req, res) => {
    const saved = await service.isSaved(new ObjectId(res.locals.user.id), res.locals.listingId);
    res.json({ saved });
  });

  router.put("/:listingId", async (_req, res) => {
    const saved = await service.save(new ObjectId(res.locals.user.id), res.locals.listingId);
    if (!saved) {
      res.status(404).json({ message: "Listing not available" });
      return;
    }
    res.json({ saved });
  });

  router.delete("/:listingId", async (_req, res) => {
    await service.remove(new ObjectId(res.locals.user.id), res.locals.listingId);
    res.json({ saved: false });
  });

  return router;
}
