import { json, Router, type ErrorRequestHandler, type Request } from "express";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import { objectId } from "../../validation.js";
import { parseImageUpload } from "../../middlewares/image-upload.js";
import { categories, categoryKey, CategoryImageError } from "./categories.js";

const fields = z.strictObject({
  name: z.string().trim().min(1).max(60).refine((name) => /[\p{L}\p{N}]/u.test(categoryKey(name))),
  description: z.string().trim().max(200),
  active: z.boolean(),
});

const createInput = fields.extend({
  description: fields.shape.description.default(""),
  active: fields.shape.active.default(true),
});
const updateInput = fields.partial().extend({ removeImage: z.literal(true).optional() });

function categoryBody(req: Request) {
  if (!req.is("multipart/form-data")) return req.body;
  const { active } = req.body;
  if (active === "true" || active === "false") return { ...req.body, active: active === "true" };
  return req.body;
}

const categoryErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof CategoryImageError) {
    res.status(502).json({ message: "Couldn’t upload the category image. Please try again." });
    return;
  }
  if (err instanceof MongoServerError && err.code === 11000) {
    res.status(409).json({ message: "A category with this name or slug already exists." });
    return;
  }
  next(err);
};

export function createPublicCategoriesRouter(db: Db) {
  const router = Router();
  const service = categories(db);
  router.get("/", async (_req, res) => {
    res.json(await service.listPublic());
  });
  return router;
}

export function createAdminCategoriesRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = categories(db);
  router.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  }, json({ limit: "8kb" }));

  router.get("/", async (_req, res) => {
    res.json(await service.listAdmin());
  });

  router.post("/", parseImageUpload, async (req, res) => {
    const input = createInput.safeParse(categoryBody(req));
    if (!input.success) {
      res.status(400).json({ message: "Invalid category data" });
      return;
    }
    res.status(201).json(await service.create(input.data, req.file?.buffer));
  });

  router.get("/:id", async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid category ID" });
      return;
    }
    const category = await service.get(id.data);
    if (!category) {
      res.status(404).json({ message: "Category not found" });
      return;
    }
    res.json(category);
  });

  router.patch("/:id", parseImageUpload, async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid category ID" });
      return;
    }
    const input = updateInput.safeParse(categoryBody(req));
    if (!input.success || (req.file && input.data.removeImage) || (!req.file && !Object.keys(input.data).length)) {
      res.status(400).json({ message: "Invalid category data" });
      return;
    }
    const { removeImage, ...changes } = input.data;
    const category = await service.update(id.data, changes, req.file?.buffer, removeImage);
    if (!category) {
      res.status(404).json({ message: "Category not found" });
      return;
    }
    res.json(category);
  });

  router.use(categoryErrors);
  return router;
}
