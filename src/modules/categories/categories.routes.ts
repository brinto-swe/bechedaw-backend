import { json, Router, type ErrorRequestHandler } from "express";
import { MongoServerError, ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { categories, categoryKey } from "./categories.js";

const fields = z.strictObject({
  name: z.string().trim().min(1).max(60).refine((name) => /[\p{L}\p{N}]/u.test(categoryKey(name))),
  description: z.string().trim().max(200),
  active: z.boolean(),
});

const createInput = fields.extend({
  description: fields.shape.description.default(""),
  active: fields.shape.active.default(true),
});
const updateInput = fields.partial().refine((input) => Object.keys(input).length > 0);
const categoryId = z.string().refine((id) => ObjectId.isValid(id)).transform((id) => new ObjectId(id));

const categoryErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof MongoServerError && err.code === 11000) {
    res.status(409).json({ message: "A category with this name or slug already exists." });
    return;
  }
  if (err.type === "entity.parse.failed") {
    res.status(400).json({ message: "Invalid JSON body" });
    return;
  }
  if (err.type === "entity.too.large") {
    res.status(413).json({ message: "Category request too large" });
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

export function createAdminCategoriesRouter(db: Db) {
  const router = Router();
  const service = categories(db);
  router.use(json({ limit: "8kb" }));

  router.get("/", async (_req, res) => {
    res.json(await service.listAdmin());
  });

  router.post("/", async (req, res) => {
    const input = createInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Invalid category data" });
      return;
    }
    res.status(201).json(await service.create(input.data));
  });

  router.get("/:id", async (req, res) => {
    const id = categoryId.safeParse(req.params.id);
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

  router.patch("/:id", async (req, res) => {
    const id = categoryId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid category ID" });
      return;
    }
    const input = updateInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Invalid category data" });
      return;
    }
    const category = await service.update(id.data, input.data);
    if (!category) {
      res.status(404).json({ message: "Category not found" });
      return;
    }
    res.json(category);
  });

  router.use(categoryErrors);
  return router;
}
