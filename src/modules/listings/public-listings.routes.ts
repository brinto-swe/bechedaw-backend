import { Router } from "express";
import type { Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { publicListings } from "./listings.js";

const price = z.string().trim().regex(/^\d+(\.\d{1,2})?$/).transform(Number)
  .pipe(z.number().max(Number.MAX_SAFE_INTEGER / 100));

const listQuery = pagination.extend({
  featured: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(200).regex(/^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*$/u).optional(),
  condition: z.string().trim().min(1).max(60).optional(),
  location: z.string().trim().min(1).max(120).optional(),
  minPrice: price.optional(),
  maxPrice: price.optional(),
  sort: z.enum(["newest", "price-asc", "price-desc"]).default("newest"),
}).refine(({ minPrice, maxPrice }) => minPrice === undefined || maxPrice === undefined || minPrice <= maxPrice);

export function createPublicListingsRouter(db: Db) {
  const router = Router();
  const service = publicListings(db);

  router.get("/", async (req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid listing query" });
      return;
    }
    res.json(await service.list(query.data));
  });

  router.get("/filters", async (_req, res) => {
    res.json(await service.filters());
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

  return router;
}
