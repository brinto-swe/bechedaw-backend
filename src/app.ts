import cors from "cors";
import express from "express";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFound } from "./middlewares/not-found.js";
import { healthRouter } from "./modules/health/health.routes.js";

export function createApp(frontendOrigin: string) {
  const app = express();

  app.use(cors({ origin: [frontendOrigin] }));
  app.use("/api/health", healthRouter);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
