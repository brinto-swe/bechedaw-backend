import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express from "express";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFound } from "./middlewares/not-found.js";
import type { createAuth } from "./modules/auth/auth.js";
import { healthRouter } from "./modules/health/health.routes.js";

export function createApp(frontendOrigin: string, auth: ReturnType<typeof createAuth>) {
  const app = express();

  app.use(cors({
    origin: (origin, callback) => callback(null, origin === frontendOrigin),
    credentials: true,
  }));
  app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use("/api/health", healthRouter);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
