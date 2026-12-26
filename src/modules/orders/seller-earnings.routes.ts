import { Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { dateRangeQuery } from "../../validation.js";
import { sellerEarnings } from "./seller-earnings.js";

export function createSellerEarningsRouter(db: Db) {
  const router = Router();
  router.get("/", async (req, res) => {
    const query = dateRangeQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Choose a whole number of days from 1 to 90." });
      return;
    }
    res.json(await sellerEarnings(db, new ObjectId(res.locals.user.id), query.data.days));
  });
  return router;
}
