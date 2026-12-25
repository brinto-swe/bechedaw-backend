import { Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { requireRole } from "../../middlewares/authorization.js";
import { sellerApplications } from "./seller-applications.js";

export function createSellerApplicationRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const applications = sellerApplications(db);

  router.use((req, res, next) => {
    const origin = req.get("origin");
    if (req.method === "POST" && origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  });

  router.get("/me", requireRole("buyer", "seller"), async (_req, res) => {
    const { id, role, accountIntent } = res.locals.user;
    const status = await applications.getStatus(new ObjectId(id));
    res.json({ status, eligible: role === "buyer" && accountIntent === "sell" });
  });

  router.post("/", requireRole("buyer"), async (_req, res) => {
    if (res.locals.user.accountIntent !== "sell") {
      res.status(403).json({ message: "This account is not eligible to sell." });
      return;
    }
    const status = await applications.submit(new ObjectId(res.locals.user.id));
    res.json({ status });
  });

  router.get("/pending", requireRole("admin"), async (_req, res) => {
    res.json(await applications.listPending());
  });

  router.post("/:id/approve", requireRole("admin"), async (req, res) => {
    const { id } = req.params;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ message: "Invalid application ID" });
      return;
    }
    const result = await applications.approve(
      new ObjectId(id),
      new ObjectId(res.locals.user.id),
    );
    if (result === "missing") {
      res.status(404).json({ message: "Application not found" });
      return;
    }
    if (result === "conflict") {
      res.status(409).json({ message: "This application cannot be approved." });
      return;
    }
    res.json({ status: result });
  });

  return router;
}
