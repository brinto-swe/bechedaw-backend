import { Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { objectId, pagination } from "../../validation.js";
import { sellerOrders } from "./orders.js";
import { fulfillmentAction } from "./fulfillment.js";

export function createSellerOrdersRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const service = sellerOrders(db);
  router.patch("/:id/ship", fulfillmentAction(db, frontendOrigin, "ship"));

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
