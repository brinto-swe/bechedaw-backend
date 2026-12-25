import type { ClientSession, ObjectId } from "mongodb";
import type { createDatabase } from "../../config/database.js";
import { roleSchema, userCollection } from "./roles.js";

type Database = ReturnType<typeof createDatabase>;
type Account = { _id: ObjectId; email: string; role?: unknown };
type Options = { email: string; confirmId?: string };

export class BootstrapRefusal extends Error {}

export async function bootstrapAdmin({ client, db }: Database, options: Options) {
  const users = db.collection<Account>(userCollection);
  const email = options.email.trim().toLowerCase();

  async function matchAccount(session?: ClientSession) {
    const matches = await users.find({ email }, {
      session,
      projection: { _id: 1, role: 1 },
      limit: 2,
    }).toArray();
    if (matches.length === 0) throw new BootstrapRefusal("No matching account.");
    if (matches.length > 1) throw new BootstrapRefusal("Multiple matching accounts.");
    return matches[0];
  }

  if (options.confirmId === undefined) {
    const account = await matchAccount();
    return {
      id: account._id.toHexString(),
      role: roleSchema.safeParse(account.role).data ?? "unknown",
      status: "Preview only.",
    };
  }

  return client.withSession((session) => session.withTransaction(async () => {
    const account = await matchAccount(session);
    const id = account._id.toHexString();
    if (id !== options.confirmId) throw new BootstrapRefusal("Account ID does not match.");

    const otherAdmin = await users.findOne(
      { role: "admin", _id: { $ne: account._id } },
      { session, projection: { _id: 1 } },
    );
    if (otherAdmin) throw new BootstrapRefusal("Another admin already exists.");
    const role = roleSchema.safeParse(account.role).data;
    if (!role) throw new BootstrapRefusal("Account has an unknown role.");
    if (role === "admin") return { id, role, status: "Already admin. No changes." };

    // Concurrent bootstraps must contend on the same key, even for different users.
    const locks = db.collection<{ _id: string }>("admin_bootstrap_locks");
    const lock = { _id: "first-admin" };
    await locks.insertOne(lock, { session });
    const result = await users.updateOne(
      { _id: account._id, email, role },
      { $set: { role: "admin" } },
      { session },
    );
    if (result.modifiedCount !== 1) throw new BootstrapRefusal("Account changed. Preview again.");
    await locks.deleteOne(lock, { session });
    return { id, role, status: "Promoted to admin." };
  }));
}
