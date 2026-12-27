import type { Db } from "mongodb";

type Window = { _id: string; count: number; expiresAt: Date };
const windowMs = 60_000;
const maxRequests = 10;

export async function ensureRateLimitIndexes(db: Db) {
  await db.collection<Window>("assistant_limits").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.collection<Window>("contact_limits").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

export async function consumeRequest(db: Db, userId: string, collection: "assistant_limits" | "contact_limits" = "assistant_limits") {
  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const expiresAt = new Date((bucket + 1) * windowMs);
  // The unique _id and atomic increment share one counter across all instances.
  const window = await db.collection<Window>(collection).findOneAndUpdate(
    { _id: `${userId}:${bucket}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
    { upsert: true, returnDocument: "after" },
  );
  if (!window) throw new Error("Could not update rate limit");
  if (window.count <= maxRequests) return 0;
  return Math.ceil((expiresAt.getTime() - now) / 1000);
}
