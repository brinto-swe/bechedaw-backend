import { createDatabase } from "../config/database.js";
import { readEnv } from "../config/env.js";
import { backfillRoles } from "../modules/auth/backfill-roles.js";

async function migrate() {
  const database = createDatabase(readEnv());
  try {
    await database.connect();
    const count = await backfillRoles(database.db);
    console.log(`Assigned the buyer role to ${count} users.`);
  } finally {
    await database.close();
  }
}

migrate().catch(() => {
  console.error("Role backfill failed.");
  process.exitCode = 1;
});
