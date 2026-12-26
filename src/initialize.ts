import { createApp } from "./create-app.js";
import { createDatabase } from "./config/database.js";
import { readEnv } from "./config/env.js";
import { configureHttpsProxy } from "./config/https-proxy.js";
import { createAuth } from "./modules/auth/auth.js";
import { ensureAssistantIndexes } from "./modules/assistant/rate-limit.js";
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
    if (env.GEMINI_API_KEY) await ensureAssistantIndexes(database.db);

    const app = createApp(
      env.FRONTEND_ORIGIN,
      auth,
      database.db,
      env.SSLCOMMERZ_SANDBOX_ENABLED ? createSandboxGateway(env) : undefined,
      env.SSLCOMMERZ_SANDBOX_ENABLED ? createVerificationGateway(env) : undefined,
      env.GEMINI_API_KEY,
    );
    return { app, port: env.PORT, close: database.close };
  } catch (error) {
    await database.close().catch(() => console.error("MongoDB client shutdown failed."));
    throw error;
  }
}
