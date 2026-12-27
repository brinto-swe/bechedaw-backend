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
) {
  const app = express();
  app.locals.db = db;

  app.use(cors({
    origin: (origin, callback) => callback(null, origin === frontendOrigin),
    credentials: true,
  }));
  app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use("/api/assistant", requireSession(auth, db), createAssistantRouter(db, frontendOrigin, geminiApiKey));
  app.use(paymentPath, createPaymentRouter(db, verificationGateway, frontendOrigin));
  app.get("/api/me", requireSession(auth, db), requireRole(...roles), (_req, res) => {
    res.json({ role: res.locals.user.role });
  });
  app.use("/api/me/profile", requireSession(auth, db), requireRole("buyer", "seller"),
    createProfileRouter(db, frontendOrigin));
  app.use("/api/admin/users", requireSession(auth, db), requireRole("admin"),
    createAdminUsersRouter(db, frontendOrigin));
  app.use("/api/admin/analytics", requireSession(auth, db), requireRole("admin"),
    createAdminAnalyticsRouter(db));
  app.use("/api/admin/listings", requireSession(auth, db), requireRole("admin"),
    createAdminListingsRouter(db, frontendOrigin));
  app.use("/api/admin/orders", requireSession(auth, db), requireRole("admin"), createAdminOrdersRouter(db));
  app.use("/api/admin/payments", requireSession(auth, db), requireRole("admin"), createAdminPaymentsRouter(db));
  app.use("/api/admin/reviews", requireSession(auth, db), requireRole("admin"),
    createAdminReviewsRouter(db, frontendOrigin));
  app.use("/api/categories", createPublicCategoriesRouter(db));
  app.use("/api/contact", createContactRouter(db, frontendOrigin));
  app.use("/api/admin/contact", requireSession(auth, db), requireRole("admin"), createInboxRouter(db, frontendOrigin));
  app.use("/api/listings", createPublicListingsRouter(db));
  app.use("/api/reviews", createPublicReviewsRouter(db));
  app.use("/api/admin/categories", requireSession(auth, db), requireRole("admin"),
    createAdminCategoriesRouter(db, frontendOrigin));
  app.use("/api/seller/listings", requireSession(auth, db), requireRole("seller"),
    createSellerListingsRouter(db, frontendOrigin));
  app.use("/api/seller/orders", requireSession(auth, db), requireRole("seller"),
    createSellerOrdersRouter(db, frontendOrigin));
  app.use("/api/seller/earnings", requireSession(auth, db), requireRole("seller"),
    createSellerEarningsRouter(db));
  app.use("/api/seller/reviews", requireSession(auth, db), requireRole("seller"),
    createSellerReviewsRouter(db));
  app.use("/api/buyer/orders", requireSession(auth, db), requireRole("buyer"),
    createBuyerOrdersRouter(db, frontendOrigin, checkoutGateway));
  app.use("/api/buyer/wishlist", requireSession(auth, db), requireRole("buyer"),
    createBuyerWishlistRouter(db, frontendOrigin));
  app.use("/api/seller-applications", requireSession(auth, db),
    createSellerApplicationRouter(db, frontendOrigin));
  app.use("/api/health", healthRouter);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
