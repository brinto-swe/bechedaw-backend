import { createDatabase } from "../config/database.js";
import { readEnv } from "../config/env.js";
import { createVerificationGateway } from "../modules/orders/sslcommerz.js";
import { transactionId, verifyPayment } from "../modules/orders/verification.js";

async function main() {
  const [flag, value, ...rest] = process.argv.slice(2);
  if (flag !== "--transaction-id" || rest.length || !transactionId.safeParse(value).success) {
    console.error("Usage: npm run payments:reconcile -- --transaction-id <id>");
    process.exitCode = 1;
    return;
  }
  const env = readEnv();
  if (!env.SSLCOMMERZ_SANDBOX_ENABLED) {
    console.error("Sandbox payments are disabled.");
    process.exitCode = 1;
    return;
  }
  const database = createDatabase(env);
  try {
    await database.connect();
    const status = await verifyPayment(database.db, createVerificationGateway(env), value);
    console.log(`Reconciliation status: ${status}`);
    if (status === "missing" || status === "review") process.exitCode = 1;
  } finally {
    await database.close();
  }
}

main().catch(() => {
  console.error("Payment reconciliation failed.");
  process.exitCode = 1;
});
