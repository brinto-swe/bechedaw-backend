import type { Db } from "mongodb";
import { userCollection } from "./roles.js";

export async function backfillRoles(db: Db) {
  const result = await db.collection(userCollection).updateMany(
    { role: { $exists: false } },
    { $set: { role: "buyer" } },
  );
  return result.modifiedCount;
}
