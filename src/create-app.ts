import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express from "express";
import type { Db } from "mongodb";
import { requireRole, requireSession } from "./middlewares/authorization.js";
import { createAssistantRouter } from "./modules/assistant/assistant.routes.js";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFound } from "./middlewares/not-found.js";
import { createAdminUsersRouter } from "./modules/admin/admin-users.routes.js";
import { createAdminAnalyticsRouter } from "./modules/admin/admin-analytics.routes.js";
import type { createAuth } from "./modules/auth/auth.js";
import { roles } from "./modules/auth/roles.js";
import { createProfileRouter } from "./modules/profile/profile.routes.js";
import { createAdminCategoriesRouter, createPublicCategoriesRouter } from "./modules/categories/categories.routes.js";
import { createContactRouter, createInboxRouter } from "./modules/contact/contact.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { createAdminListingsRouter } from "./modules/listings/admin-listings.routes.js";
import { createPublicListingsRouter } from "./modules/listings/public-listings.routes.js";
import { createSellerListingsRouter } from "./modules/listings/seller-listings.routes.js";
import { createAdminOrdersRouter, createAdminPaymentsRouter } from "./modules/orders/admin-transactions.routes.js";
import { createBuyerOrdersRouter } from "./modules/orders/buyer-orders.routes.js";
import { createBuyerWishlistRouter } from "./modules/wishlist/wishlist.routes.js";
import { createPaymentRouter } from "./modules/orders/payment.routes.js";
import { createSellerEarningsRouter } from "./modules/orders/seller-earnings.routes.js";
import { createSellerOrdersRouter } from "./modules/orders/seller-orders.routes.js";
import { paymentPath, type CheckoutGateway, type VerificationGateway } from "./modules/orders/sslcommerz.js";
import { createAdminReviewsRouter, createPublicReviewsRouter, createSellerReviewsRouter } from "./modules/reviews/reviews.routes.js";
import { createSellerApplicationRouter } from "./modules/seller-applications/seller-applications.routes.js";

export function createApp(
  frontendOrigin: string,
  auth: ReturnType<typeof createAuth>,
  db: Db,
  checkoutGateway?: CheckoutGateway,
  verificationGateway?: VerificationGateway,
  geminiApiKey?: string,
  strictJwtRequired = true,
) {
  const app = express();
  const authenticate = requireSession(auth, db, strictJwtRequired);
  app.locals.db = db;

  app.use(cors({
    origin: (origin, callback) => callback(null, origin === frontendOrigin),
    credentials: true,
  }));
  app.use("/api/auth", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use("/api/assistant", authenticate, createAssistantRouter(db, frontendOrigin, geminiApiKey));
  app.use(paymentPath, createPaymentRouter(db, verificationGateway, frontendOrigin));
  app.get("/api/me", authenticate, requireRole(...roles), (_req, res) => {
    res.json({ role: res.locals.user.role });
  });
  app.use("/api/me/profile", authenticate, requireRole("buyer", "seller"),
    createProfileRouter(db, frontendOrigin));
  app.use("/api/admin/users", authenticate, requireRole("admin"),
    createAdminUsersRouter(db, frontendOrigin));
  app.use("/api/admin/analytics", authenticate, requireRole("admin"),
    createAdminAnalyticsRouter(db));
  app.use("/api/admin/listings", authenticate, requireRole("admin"),
    createAdminListingsRouter(db, frontendOrigin));
  app.use("/api/admin/orders", authenticate, requireRole("admin"), createAdminOrdersRouter(db));
  app.use("/api/admin/payments", authenticate, requireRole("admin"), createAdminPaymentsRouter(db));
  app.use("/api/admin/reviews", authenticate, requireRole("admin"),
    createAdminReviewsRouter(db, frontendOrigin));
  app.use("/api/categories", createPublicCategoriesRouter(db));
  app.use("/api/contact", createContactRouter(db, frontendOrigin));
  app.use("/api/admin/contact", authenticate, requireRole("admin"), createInboxRouter(db, frontendOrigin));
  app.use("/api/listings", createPublicListingsRouter(db));
  app.use("/api/reviews", createPublicReviewsRouter(db));
  app.use("/api/admin/categories", authenticate, requireRole("admin"),
    createAdminCategoriesRouter(db, frontendOrigin));
  app.use("/api/seller/listings", authenticate, requireRole("seller"),
    createSellerListingsRouter(db, frontendOrigin));
  app.use("/api/seller/orders", authenticate, requireRole("seller"),
    createSellerOrdersRouter(db, frontendOrigin));
  app.use("/api/seller/earnings", authenticate, requireRole("seller"),
    createSellerEarningsRouter(db));
  app.use("/api/seller/reviews", authenticate, requireRole("seller"),
    createSellerReviewsRouter(db));
  app.use("/api/buyer/orders", authenticate, requireRole("buyer"),
    createBuyerOrdersRouter(db, frontendOrigin, checkoutGateway));
  app.use("/api/buyer/wishlist", authenticate, requireRole("buyer"),
    createBuyerWishlistRouter(db, frontendOrigin));
  app.use("/api/seller-applications", authenticate,
    createSellerApplicationRouter(db, frontendOrigin));
  app.use("/api/health", healthRouter);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
