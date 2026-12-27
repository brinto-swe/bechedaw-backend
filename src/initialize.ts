import { createApp } from "./create-app.js";
import { createDatabase } from "./config/database.js";
import { readEnv } from "./config/env.js";
import { configureHttpsProxy } from "./config/https-proxy.js";
import { createAuth } from "./modules/auth/auth.js";
import { ensureRateLimitIndexes } from "./middlewares/rate-limit.js";
import { ensureCategoryIndexes } from "./modules/categories/categories.js";
import { ensureListingIndexes } from "./modules/listings/listings.js";
import { ensureOrderIndexes } from "./modules/orders/orders.js";
import { ensureReviewIndexes } from "./modules/reviews/reviews.js";
import { ensureWishlistIndexes } from "./modules/wishlist/wishlist.js";
import { createSandboxGateway, createVerificationGateway } from "./modules/orders/sslcommerz.js";

export async function initializeApp() {
  const env = readEnv();
  configureHttpsProxy(env.BETTER_AUTH_URL);
  const database = createDatabase(env);
  try {
    await database.connect();
    const auth = createAuth(env, database);
    await auth.$context;
    await ensureCategoryIndexes(database.db);
    await ensureListingIndexes(database.db);
    await ensureOrderIndexes(database.db);
    await ensureReviewIndexes(database.db);
    await ensureWishlistIndexes(database.db);
    await ensureRateLimitIndexes(database.db);
    await database.db.collection("contact_messages").createIndex({ createdAt: -1, _id: -1 });

    const app = createApp(
      env.FRONTEND_ORIGIN,
      auth,
      database.db,
      env.SSLCOMMERZ_SANDBOX_ENABLED ? createSandboxGateway(env) : undefined,
      env.SSLCOMMERZ_SANDBOX_ENABLED ? createVerificationGateway(env) : undefined,
      env.GEMINI_API_KEY,
      env.STRICT_JWT_REQUIRED,
    );
    return { app, port: env.PORT, close: database.close };
  } catch (error) {
    await database.close().catch(() => console.error("MongoDB client shutdown failed."));
    throw error;
  }
}
