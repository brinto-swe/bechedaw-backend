import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { objectId, pagination } from "../../validation.js";
import { createBuyerReviewRouter } from "../reviews/reviews.routes.js";
import { reviews } from "../reviews/reviews.js";
import { buyerOrders } from "./orders.js";
import { fulfillmentAction } from "./fulfillment.js";
import { initiateCheckout } from "./checkout.js";
import { checkoutCustomer } from "./checkout-customer.js";
import type { CheckoutGateway } from "./sslcommerz.js";

const createInput = z.strictObject({ listingId: objectId });

const checkoutErrors = {
  missing: [404, "Order not found"],
  disabled: [503, "Checkout is currently disabled."],
  ineligible: [409, "This order or listing is no longer eligible for checkout."],
  "invalid-amount": [400, "Checkout requires an amount between BDT 10 and 500,000."],
  reserved: [409, "Another checkout is active for this listing."],
  initializing: [409, "Checkout is already being initialized."],
  rejected: [502, "Checkout was rejected. Please try again."],
  reconciliation: [409, "Checkout could not be confirmed. The attempt requires reconciliation."],
} as const;

export function createBuyerOrdersRouter(db: Db, frontendOrigin: string, gateway?: CheckoutGateway) {
  const router = Router();
  const service = buyerOrders(db);
  const reviewService = reviews(db);

  router.use((req, res, next) => {
    const origin = req.get("origin");
    if ((req.method === "POST" || req.method === "PATCH") && origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  });

  router.use(createBuyerReviewRouter(db));
  router.patch("/:id/deliver", fulfillmentAction(db, frontendOrigin, "deliver"));

  router.post("/", json({ limit: "8kb" }), async (req, res) => {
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

  router.post("/:id/checkout", json({ limit: "8kb" }), async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid order ID" });
      return;
    }
    const customer = checkoutCustomer.safeParse(req.body);
    if (!customer.success) {
      res.status(400).json({
        message: "Check your checkout details.",
        fieldErrors: z.flattenError(customer.error).fieldErrors,
      });
      return;
    }
    const result = await initiateCheckout(db, new ObjectId(res.locals.user.id), id.data, customer.data, gateway);
    if (typeof result === "string") {
      const [status, message] = checkoutErrors[result];
      res.status(status).json({ code: result, message });
      return;
    }
    res.json(result);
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
    const buyerId = new ObjectId(res.locals.user.id);
    const order = await service.get(buyerId, id.data);
    if (!order) {
      res.status(404).json({ message: "Order not found" });
      return;
    }
    res.json({ ...order, review: await reviewService.forOrder(buyerId, id.data) });
  });

  return router;
}
