import { createServer, type Server } from "node:http";
import { createApp } from "./app.js";
import { createDatabase } from "./config/database.js";
import { readEnv } from "./config/env.js";
import { configureHttpsProxy } from "./config/https-proxy.js";
import { createAuth } from "./modules/auth/auth.js";
import { ensureCategoryIndexes } from "./modules/categories/categories.js";
import { ensureListingIndexes } from "./modules/listings/listings.js";
import { ensureOrderIndexes } from "./modules/orders/orders.js";
import { ensureReviewIndexes } from "./modules/reviews/reviews.js";
import { ensureWishlistIndexes } from "./modules/wishlist/wishlist.js";
import { createSandboxGateway, createVerificationGateway } from "./modules/orders/sslcommerz.js";

async function start() {
  const env = readEnv();
  configureHttpsProxy(env.BETTER_AUTH_URL);
  const database = createDatabase(env);
  let server: Server | undefined;
  let stopping = false;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    if (server?.listening) {
      const runningServer = server;
      await new Promise<void>((resolve) => runningServer.close(() => resolve()));
    }
    try {
      await database.close();
    } catch {
      console.error("MongoDB client shutdown failed.");
      process.exitCode = 1;
    }
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  try {
    await database.connect();
  } catch {
    if (!stopping) {
      console.error("MongoDB startup connection or ping failed.");
      process.exitCode = 1;
      await shutdown();
    }
    return;
  }

  if (stopping) return;
  try {
    const auth = createAuth(env, database);
    await auth.$context;
    await ensureCategoryIndexes(database.db);
    await ensureListingIndexes(database.db);
    await ensureOrderIndexes(database.db);
    await ensureReviewIndexes(database.db);
    await ensureWishlistIndexes(database.db);
    if (stopping) return;
    const app = createApp(
      env.FRONTEND_ORIGIN, auth, database.db, createSandboxGateway(env), createVerificationGateway(env),
    );
    server = createServer(app);
  } catch {
    console.error("Auth or database index initialization failed.");
    process.exitCode = 1;
    await shutdown();
    return;
  }
  server.on("error", () => {
    console.error("HTTP server failed to start.");
    process.exitCode = 1;
    void shutdown();
  });
  server.listen(env.PORT, () => {
    console.log(`MongoDB ping succeeded. Server listening on port ${env.PORT}`);
  });
}

start().catch((error: unknown) => {
  console.error(error instanceof Error && error.message.startsWith("Invalid environment variable")
    ? error.message
    : "Server startup failed.");
  process.exitCode = 1;
});
