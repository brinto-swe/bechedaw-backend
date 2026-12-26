import { json, Router, type RequestHandler } from "express";
import { ObjectId, type Db, type Filter } from "mongodb";
import { z } from "zod";
import { literalSearch, objectId, pagination } from "../../validation.js";
import { blockedStatuses, roleSchema, userCollection } from "../auth/roles.js";
import { manageUser, projection, userChanges, userDetail, userSummary, type User } from "./admin-users.js";

const listQuery = pagination.extend({
  search: z.string().trim().max(100).optional(),
  role: roleSchema.optional(),
  status: z.enum(["active", "banned"]).optional(),
});

const failures = {
  self: [403, "You can’t manage your own account here."],
  forbidden: [403, "Admin access is required."],
  missing: [404, "User not found"],
  duplicate: [409, "This email is already in use."],
  banned: [409, "Unban this user before changing their role."],
} as const;

export function createAdminUsersRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const users = db.collection<User>(userCollection);

  router.get("/", async (req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid user query" });
      return;
    }

    const { page, limit, search, role, status } = query.data;
    const filter: Filter<User> = {};
    if (role) filter.role = role;
    if (status) filter.status = status === "banned" ? { $in: blockedStatuses } : { $nin: blockedStatuses };
    if (search) {
      const pattern = new RegExp(literalSearch(search), "i");
      filter.$or = [{ name: pattern }, { email: pattern }];
    }

    const [items, total] = await Promise.all([
      users.find(filter, { projection })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      users.countDocuments(filter),
    ]);
    res.json({ items: items.map((user) => userSummary(user, res.locals.user.id)), page, limit, total });
  });

  router.get("/:id", async (req, res) => {
    const { id } = req.params;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ message: "Invalid user ID" });
      return;
    }
    const user = await users.findOne({ _id: new ObjectId(id) }, { projection });
    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    res.json(userDetail(user, res.locals.user.id));
  });

  const manage: RequestHandler = async (req, res) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    const id = objectId.safeParse(req.params.id);
    const input = req.method === "DELETE" ? null : userChanges.safeParse(req.body);
    if (!id.success || input?.success === false) {
      res.status(400).json({ message: "Invalid user ID or account changes." });
      return;
    }
    const result = await manageUser(db, new ObjectId(res.locals.user.id), id.data, input?.data ?? null);
    if (result === "deleted") {
      res.json({ deleted: true });
    } else if (typeof result === "string") {
      const [status, message] = failures[result];
      res.status(status).json({ message });
    } else {
      res.json(result);
    }
  };
  router.patch("/:id", json({ limit: "4kb" }), manage);
  router.delete("/:id", manage);

  return router;
}
