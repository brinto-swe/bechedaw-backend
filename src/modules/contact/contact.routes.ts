import { createHash } from "node:crypto";
import { json, Router, type RequestHandler } from "express";
import type { Db } from "mongodb";
import { z } from "zod";
import { consumeRequest } from "../../middlewares/rate-limit.js";
import { objectId, pagination } from "../../validation.js";

const input = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  subject: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(2000),
});
type Message = z.infer<typeof input> & { createdAt: Date; resolved: boolean };

function checkOrigin(frontendOrigin: string): RequestHandler {
  return (req, res, next) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  };
}

export function createContactRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  router.post("/", checkOrigin(frontendOrigin), json({ limit: "12kb" }), async (req, res) => {
    const result = input.safeParse(req.body);
    if (!result.success) {
      res.status(400).json({ message: "Check your name, email, subject and message." });
      return;
    }
    const key = createHash("sha256").update(result.data.email).digest("hex");
    const retry = await consumeRequest(db, key, "contact_limits");
    if (retry) {
      res.set("Retry-After", String(retry)).status(429).json({ message: "Please wait a minute before sending another message." });
      return;
    }
    await db.collection<Message>("contact_messages").insertOne({ ...result.data, createdAt: new Date(), resolved: false });
    res.status(201).json({ received: true });
  });
  return router;
}

export function createInboxRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const messages = db.collection<Message>("contact_messages");
  router.get("/", async (req, res) => {
    const query = pagination.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid inbox page" });
      return;
    }
    const { page, limit } = query.data;
    const [rows, total] = await Promise.all([
      messages.find().sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      messages.countDocuments(),
    ]);
    const items = rows.map(({ _id, name, email, subject, message, createdAt, resolved }) => ({
      id: _id.toHexString(), name, email, subject, message, createdAt, resolved,
    }));
    res.json({ items, page, limit, total });
  });
  router.patch("/:id", checkOrigin(frontendOrigin), json({ limit: "1kb" }), async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    const change = z.strictObject({ resolved: z.boolean() }).safeParse(req.body);
    if (!id.success || !change.success) {
      res.status(400).json({ message: "Invalid message or status" });
      return;
    }
    const result = await messages.updateOne({ _id: id.data }, { $set: change.data });
    if (!result.matchedCount) {
      res.status(404).json({ message: "Message not found" });
      return;
    }
    res.json(change.data);
  });
  return router;
}
