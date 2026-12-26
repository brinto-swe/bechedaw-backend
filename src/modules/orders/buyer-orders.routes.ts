import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { buyerOrders } from "./orders.js";

const createInput = z.strictObject({ listingId: objectId });

export function createBuyerOrdersRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = buyerOrders(db);

  router.post("/", json({ limit: "8kb" }), async (req, res) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    const input = createInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Provide only a valid listing ID." });
      return;
    }
    const result = await service.create(new ObjectId(res.locals.user.id), input.data.listingId);
    if (result === "missing") {
      res.status(404).json({ message: "Listing not found" });
      return;
    }
    if (result === "self-purchase") {
      res.status(403).json({ message: "You cannot order your own listing." });
      return;
    }
    res.status(result.created ? 201 : 200).json(result.order);
  });

  router.get("/", async (req, res) => {
    const query = pagination.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid order query" });
      return;
    }
    const { page, limit } = query.data;
    res.json(await service.list(new ObjectId(res.locals.user.id), page, limit));
  });

  router.get("/:id", async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid order ID" });
      return;
    }
    const order = await service.get(new ObjectId(res.locals.user.id), id.data);
    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    res.json(order);
  });

  return router;
}
