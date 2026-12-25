import { MongoClient } from "mongodb";
import type { readEnv } from "./env.js";

export function createDatabase(env: ReturnType<typeof readEnv>) {
  let client: MongoClient;
  try {
    client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  } catch {
    throw new Error("Invalid environment variable: MONGODB_URI");
  }

  const db = client.db(env.MONGODB_DB_NAME);
  return {
    client,
    db,
    async connect() {
      await client.connect();
      await db.command({ ping: 1 });
    },
    close: () => client.close(),
  };
}
