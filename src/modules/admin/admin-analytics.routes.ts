import { Router } from "express";
import type { Db } from "mongodb";
import { dateRangeQuery } from "../../validation.js";
import { adminAnalytics } from "./admin-analytics.js";

export function createAdminAnalyticsRouter(db: Db) {
  const router = Router();
  router.get("/", async (req, res) => {
    const query = dateRangeQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Choose a whole number of days from 1 to 90." });
      return;
    }
    res.json(await adminAnalytics(db, query.data.days));
  });
  return router;
}
