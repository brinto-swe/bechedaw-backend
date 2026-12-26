import { MongoServerError, type Db, type ObjectId } from "mongodb";
import { z } from "zod";
import { blockedStatuses, isBanned, roleSchema, userCollection, type Role } from "../auth/roles.js";

export type User = {
  _id: ObjectId;
  name: string;
  email: string;
  role: Role;
  createdAt: Date;
  city?: string | null;
  status?: string;
};

export const userChanges = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional(),
  city: z.string().trim().min(1).max(100).nullable().optional(),
  role: roleSchema.optional(),
  status: z.enum(["active", "banned"]).optional(),
}).refine((changes) => Object.keys(changes).length > 0);

export const projection = { _id: 1, name: 1, email: 1, role: 1, createdAt: 1, city: 1, status: 1 };

export function userSummary(user: User, actor: string) {
  return {
    id: user._id.toHexString(),
    name: user.name,
    email: user.email,
    role: roleSchema.safeParse(user.role).data ?? null,
    createdAt: user.createdAt,
    status: isBanned(user.status) ? "banned" : "active",
    self: user._id.equals(actor),
  };
}

export function userDetail(user: User, actor: string) {
  return { ...userSummary(user, actor), city: typeof user.city === "string" ? user.city : null };
}

export async function manageUser(db: Db, actor: ObjectId, id: ObjectId, changes: z.infer<typeof userChanges> | null) {
  if (actor.equals(id)) return "self";
  const users = db.collection<User>(userCollection);
  try {
    return await db.client.withSession((session) => session.withTransaction(async () => {
      const now = new Date();
      // A concurrent ban, deletion or demotion of the acting admin must conflict with this write.
      const admin = await users.updateOne(
        { _id: actor, role: "admin", status: { $nin: blockedStatuses } },
        { $set: { lastManagementAt: now } }, { session },
      );
      if (!admin.matchedCount) return "forbidden";
      const user = await users.findOne({ _id: id }, { projection, session });
      if (!user) return "missing";

      const emailChanged = changes?.email !== undefined && changes.email !== user.email;
      if (emailChanged && await users.findOne({ email: changes.email, _id: { $ne: id } }, { session, projection: { _id: 1 } })) {
        return "duplicate";
      }
      const roleChanged = changes?.role !== undefined && changes.role !== user.role;
      const banned = isBanned(changes?.status ?? user.status);
      if (banned && roleChanged) return "banned";

      const byUser = { userId: { $in: [id, id.toHexString()] } };
      if (!changes || banned || roleChanged || emailChanged) {
        await db.collection("session").deleteMany(byUser, { session });
      }
      if (!changes || emailChanged) {
        await db.collection("verification").deleteMany({ identifier: user.email }, { session });
      }
      if (!changes || (roleChanged && user.role === "seller")) {
        await db.collection("sellerApplications").deleteOne({ _id: id }, { session });
      }
      if (user.role === "seller" || changes?.role === "seller" || !changes) {
        const unavailable = !changes || banned || (changes.role ?? user.role) !== "seller";
        await db.collection("listings").updateMany(
          { sellerId: id, status: { $in: ["approved", "pending"] } },
          { $set: { sellerUnavailable: unavailable, updatedAt: now } }, { session },
        );
      }
      if (!changes) {
        await db.collection("wishlist").deleteMany({ buyerId: id }, { session });
        await db.collection("account").deleteMany(byUser, { session });
        await users.deleteOne({ _id: id }, { session });
        return "deleted";
      }
      const updated = await users.findOneAndUpdate(
        { _id: id },
        { $set: { ...changes, updatedAt: now, ...(emailChanged && { emailVerified: false }) } },
        { projection, session, returnDocument: "after" },
      );
      if (!updated) throw new Error("User changed during update.");
      return userDetail(updated, actor.toHexString());
    }));
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) return "duplicate";
    throw error;
  }
}
