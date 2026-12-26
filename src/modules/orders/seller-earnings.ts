import type { Db, Decimal128, ObjectId } from "mongodb";
import { verifiedPaid, type Order } from "./orders.js";

const timezone = "Asia/Dhaka";
const dayMs = 86_400_000;
const dhakaOffsetMs = 6 * 3_600_000;

type Sales = { amount: Decimal128; paidOrderCount: number };
type Totals = Sales & { daily: (Sales & { date: string })[] };

export async function sellerEarnings(db: Db, sellerId: ObjectId, days: number, now = new Date()) {
  // Dhaka is UTC+06:00. Use the next local midnight as the exclusive upper bound.
  const today = Math.floor((now.getTime() + dhakaOffsetMs) / dayMs) * dayMs;
  const firstDay = today - (days - 1) * dayMs;
  const [totals] = await db.collection<Order>("orders").aggregate<Totals>([
    { $match: {
      sellerId,
      ...verifiedPaid,
      "checkout.paidAt": { $gte: new Date(firstDay - dhakaOffsetMs), $lt: new Date(today + dayMs - dhakaOffsetMs) },
    } },
    { $group: {
      _id: { $dateToString: { date: "$checkout.paidAt", format: "%Y-%m-%d", timezone } },
      amount: { $sum: { $toDecimal: "$price" } },
      paidOrderCount: { $sum: 1 },
    } },
    { $group: {
      _id: null,
      amount: { $sum: "$amount" },
      paidOrderCount: { $sum: "$paidOrderCount" },
      daily: { $push: { date: "$_id", amount: "$amount", paidOrderCount: "$paidOrderCount" } },
    } },
  ]).toArray();

  const byDate = new Map(totals?.daily.map((row) => [row.date, row]));
  const daily = Array.from({ length: days }, (_, index) => {
    const date = new Date(firstDay + index * dayMs).toISOString().slice(0, 10);
    const row = byDate.get(date);
    return {
      date,
      amount: row ? Number(row.amount.toString()) : 0,
      paidOrderCount: row?.paidOrderCount ?? 0,
    };
  });
  return {
    days,
    startDate: daily[0].date,
    endDate: daily[days - 1].date,
    grossSalesBdt: totals ? Number(totals.amount.toString()) : 0,
    paidOrderCount: totals?.paidOrderCount ?? 0,
    daily,
  };
}
