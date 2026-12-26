import { Router } from "express";
import { ObjectId, type Db, type Filter } from "mongodb";
import { z } from "zod";
import { roleSchema, userCollection, type Role } from "../auth/roles.js";

const positiveInteger = z.string().regex(/^[1-9]\d*$/).transform(Number);
const listQuery = z.strictObject({
  page: positiveInteger.pipe(z.int().max(Math.floor(Number.MAX_SAFE_INTEGER / 100))).default(1),
  limit: positiveInteger.pipe(z.int().max(100)).default(20),
  search: z.string().trim().max(100).optional(),
  role: roleSchema.optional(),
});

type User = {
  _id: ObjectId;
  name: string;
  email: string;
  role: Role;
  createdAt: Date;
  city?: string;
  status?: string;
};

const projection = { _id: 1, name: 1, email: 1, role: 1, createdAt: 1, city: 1, status: 1 };

function userSummary(user: User) {
  return {
    id: user._id.toHexString(),
    name: user.name,
    email: user.email,
    role: roleSchema.safeParse(user.role).data ?? null,
    createdAt: user.createdAt,
    status: user.status === "active" || user.status === "suspended" ? user.status : null,
  };
}

export function createAdminUsersRouter(db: Db) {
  const router = Router();
  const users = db.collection<User>(userCollection);

  router.get("/", async (req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid user query" });
      return;
    }

    const { page, limit, search, role } = query.data;
    const filter: Filter<User> = {};
    if (role) filter.role = role;
    if (search) {
      const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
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
    res.json({ items: items.map(userSummary), page, limit, total });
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
    res.json({ ...userSummary(user), city: typeof user.city === "string" ? user.city : null });
  });

  return router;
}
