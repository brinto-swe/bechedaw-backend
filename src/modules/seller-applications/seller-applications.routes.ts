import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { requireRole } from "../../middlewares/authorization.js";
import { objectId } from "../../validation.js";
import { parseDocument } from "./document-upload.js";
import { sellerApplications } from "./seller-applications.js";

const details = z.strictObject({
  businessName: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(1000),
});
const rejection = z.strictObject({ reason: z.string().trim().min(1).max(500) });
const access = z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/) });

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
    const saved = await applications.getStatus(new ObjectId(id));
    res.json({ ...saved, eligible: role === "buyer" && accountIntent === "sell" && !saved.status });
  });

  router.post("/", requireRole("buyer"), (req, res, next) => {
    if (res.locals.user.accountIntent !== "sell") {
      res.status(403).json({ message: "This account is not eligible to sell." });
      return;
    }
    next();
  }, parseDocument, async (req, res) => {
    const input = details.safeParse(req.body);
    if (!input.success || !req.file) {
      res.status(400).json({ message: "Enter a business name (up to 100 characters) and description (up to 1,000 characters)." });
      return;
    }
    res.json(await applications.submit(new ObjectId(res.locals.user.id), input.data, req.file));
  });

  router.get("/pending", requireRole("admin"), async (_req, res) => {
    res.json(await applications.listPending());
  });

  router.use("/:id", requireRole("admin"), (req, res, next) => {
    const id = objectId.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ message: "Invalid application ID" });
      return;
    }
    res.locals.applicationId = id.data;
    res.locals.adminId = new ObjectId(res.locals.user.id);
    next();
  });

  router.post("/:id/document-access", async (_req, res) => {
    const grant = await applications.grantDocument(res.locals.applicationId, res.locals.adminId);
    if (!grant) {
      res.status(404).json({ message: "No supporting document available for review." });
      return;
    }
    res.json(grant);
  });

  router.post("/:id/document", json({ limit: "1kb" }), async (req, res) => {
    const input = access.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Invalid document access request." });
      return;
    }
    const document = await applications.takeDocument(res.locals.applicationId, res.locals.adminId, input.data.token);
    if (!document) {
      res.status(403).json({ message: "Document access expired or already used. Request access again." });
      return;
    }
    const ext = document.mimeType === "application/pdf" ? "pdf" : document.mimeType === "image/jpeg" ? "jpg" : "png";
    res.set({
      "Content-Type": document.mimeType,
      "Content-Disposition": `attachment; filename="supporting-document.${ext}"`,
      "X-Content-Type-Options": "nosniff",
    });
    res.send(Buffer.from(document.content.value()));
  });

  router.post(["/:id/approve", "/:id/reject"], json({ limit: "8kb" }), async (req, res) => {
    const { applicationId, adminId } = res.locals;
    const rejecting = req.path.endsWith("/reject");
    const input = rejection.safeParse(req.body);
    if (rejecting && !input.success) {
      res.status(400).json({ message: "Enter a rejection reason of up to 500 characters." });
      return;
    }
    const result = rejecting && input.success
      ? await applications.reject(applicationId, adminId, input.data.reason)
      : await applications.approve(applicationId, adminId);
    if (result === "missing") {
      res.status(404).json({ message: "Application not found" });
      return;
    }
    if (result === "conflict") {
      res.status(409).json({ message: "This application can no longer be decided. Refresh the list." });
      return;
    }
    res.json({ status: result });
  });

  return router;
}
