import type { Db, ObjectId } from "mongodb";
import { dailySales, dhakaRange } from "./daily-sales.js";

export function sellerEarnings(db: Db, sellerId: ObjectId, days: number, now = new Date()) {
  return dailySales(db, dhakaRange(days, now), { sellerId });
}
