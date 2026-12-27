import { json, Router, type Request, type Response } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { sellerListings } from "./listings.js";
import { parseImageUpload } from "../../middlewares/image-upload.js";

const createInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(5000),
  price: z.number().positive().max(Number.MAX_SAFE_INTEGER / 100).multipleOf(0.01),
  condition: z.string().trim().min(1).max(60),
  location: z.string().trim().min(1).max(120),
  categoryId: objectId,
});

const multipartInput = createInput.extend({
  price: z.string().trim().regex(/^\d+(\.\d{1,2})?$/).transform(Number).pipe(createInput.shape.price),
});
const editInput = createInput.partial().refine((input) => Object.keys(input).length > 0);
const failures = {
  suspended: [403, "Your seller account is suspended."],
  sold: [409, "Sold listings can’t be edited or deleted."],
  checkout: [409, "A checkout is still active. Wait for it to finish before editing or deleting this listing."],
  category: [400, "Select an active category."],
  conflict: [409, "The listing changed. Reload it and try again."],
} as const;

export function createSellerListingsRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = sellerListings(db);

  router.use((req, res, next) => {
    const origin = req.get("origin");
    if (req.method !== "GET" && origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  });

  router.post("/", json({ limit: "32kb" }), parseImageUpload, async (req, res) => {
    const schema = req.is("multipart/form-data") ? multipartInput : createInput;
    const input = schema.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Invalid listing data" });
      return;
    }
    const listing = await service.create(new ObjectId(res.locals.user.id), input.data, req.file?.buffer);
    if (listing === "upload-failed") {
      res.status(502).json({ message: "Couldn’t upload the image. Please try again." });
      return;
    }
    if (!listing) {
      res.status(400).json({ message: "Select an active category." });
      return;
    }
    res.status(201).json(listing);
  });

  router.get("/", async (req, res) => {
    const query = pagination.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid listing query" });
      return;
    }
    const { page, limit } = query.data;
    res.json(await service.list(new ObjectId(res.locals.user.id), page, limit));
  });

  router.route("/:id")
    .get(handleListing)
    .patch(json({ limit: "32kb" }), handleListing)
    .delete(handleListing);

  async function handleListing(req: Request, res: Response) {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid listing ID" });
      return;
    }
    const sellerId = new ObjectId(res.locals.user.id);
    let changes;
    if (req.method === "PATCH") {
      const input = editInput.safeParse(req.body);
      if (!input.success) {
        res.status(400).json({ message: "Check the listing fields. Images can’t be changed here." });
        return;
      }
      changes = input.data;
    }
    const result = req.method === "GET" || req.method === "HEAD"
      ? await service.get(sellerId, id.data)
      : await service.change(sellerId, id.data, changes);
    if (!result) {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    if (typeof result === "string") {
      const [status, message] = failures[result];
      res.status(status).json({ message });
      return;
    }
    res.json(req.method === "DELETE" ? { id: result.id, status: result.status } : result);
  }

  return router;
}
