import { parseArgs } from "node:util";
import { z } from "zod";
import { createDatabase } from "../config/database.js";
import { readEnv } from "../config/env.js";
import { bootstrapAdmin, BootstrapRefusal } from "../modules/auth/bootstrap-admin.js";

function parseOptions() {
  const { values, tokens } = parseArgs({
    strict: true,
    allowPositionals: false,
    tokens: true,
    options: {
      email: { type: "string" },
      apply: { type: "boolean" },
      "confirm-id": { type: "string" },
    },
  });
  const email = values.email?.trim();
  const confirmId = values["confirm-id"];
  const names = tokens.filter((token) => token.kind === "option").map((token) => token.name);
  if (
    !email || !z.email().safeParse(email).success ||
    new Set(names).size !== tokens.length ||
    Boolean(values.apply) !== (confirmId !== undefined) ||
    (confirmId !== undefined && !/^[a-f0-9]{24}$/.test(confirmId))
  ) {
    throw new BootstrapRefusal("Provide --email and, for promotion, both --apply and --confirm-id <id>.");
  }
  return { email, confirmId };
}

async function main() {
  const options = parseOptions();
  const database = createDatabase(readEnv());
  try {
    await database.connect();
    const result = await bootstrapAdmin(database, options);
    console.log(`Account ID: ${result.id}`);
    console.log(`Current role: ${result.role}`);
    console.log(result.status);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof BootstrapRefusal ? error.message : "Admin bootstrap failed. Check the arguments and database connection.");
  process.exitCode = 1;
});
