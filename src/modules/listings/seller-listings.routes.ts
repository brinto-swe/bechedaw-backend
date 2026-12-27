import { json, Router } from "express";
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

export function createSellerListingsRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = sellerListings(db);

  router.post("/", (req, res, next) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  }, json({ limit: "32kb" }), parseImageUpload, async (req, res) => {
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

  return router;
}
