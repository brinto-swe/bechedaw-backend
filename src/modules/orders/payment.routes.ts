import { Router, urlencoded } from "express";
import type { Db } from "mongodb";
import type { Order } from "./orders.js";
import type { VerificationGateway } from "./sslcommerz.js";
import { notification, verifyPayment } from "./verification.js";

export function createPaymentRouter(db: Db, gateway: VerificationGateway | undefined, frontendOrigin: string) {
  const router = Router();
  router.post(["/success", "/fail", "/cancel", "/ipn"],
    urlencoded({ extended: false, limit: "32kb", parameterLimit: 100 }),
    async (req, res) => {
      const input = notification.safeParse(req.body);
      if (!input.success) {
        res.status(400).json({ message: "Invalid payment notification" });
        return;
      }
      if (!gateway) {
        res.status(503).json({ message: "Payment verification unavailable" });
        return;
      }
      const result = await verifyPayment(db, gateway, input.data.tran_id, input.data,
        req.path === "/fail" || req.path === "/cancel");
      if (result === "missing") {
        res.status(404).json({ message: "Transaction not found" });
        return;
      }
      if (req.path === "/ipn") {
        res.status(200).json({ received: true, status: result });
        return;
      }
      const order = await db.collection<Order>("orders").findOne(
        { "checkout.transactionId": input.data.tran_id }, { projection: { _id: 1 } },
      );
      if (!order) {
        res.status(404).json({ message: "Transaction not found" });
        return;
      }
      res.redirect(303, new URL(`/dashboard/buyer/orders/${order._id}`, frontendOrigin).href);
    });
  return router;
}
