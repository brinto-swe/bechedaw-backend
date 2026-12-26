import { Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { sellerEarnings } from "./seller-earnings.js";

const range = z.strictObject({
  days: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().max(90)).default(30),
});

export function createSellerEarningsRouter(db: Db) {
  const router = Router();
  router.get("/", async (req, res) => {
    const query = range.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Choose a whole number of days from 1 to 90." });
      return;
    }
    res.json(await sellerEarnings(db, new ObjectId(res.locals.user.id), query.data.days));
  });
  return router;
}
