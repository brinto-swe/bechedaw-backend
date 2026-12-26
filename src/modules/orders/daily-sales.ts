import type { Db, Decimal128, Filter } from "mongodb";
import { verifiedPaid, type Order } from "./orders.js";

const timezone = "Asia/Dhaka";
const dayMs = 86_400_000;
const dhakaOffsetMs = 6 * 3_600_000;

type Sales = { amount: Decimal128; paidOrderCount: number };
type Totals = Sales & { daily: (Sales & { date: string })[] };

export function dhakaRange(days: number, now: Date) {
  // Dhaka is UTC+06:00. Use the next local midnight as the exclusive upper bound.
  const today = Math.floor((now.getTime() + dhakaOffsetMs) / dayMs) * dayMs;
  const firstDay = today - (days - 1) * dayMs;
  const dates = Array.from({ length: days }, (_, index) =>
    new Date(firstDay + index * dayMs).toISOString().slice(0, 10));
  return {
    dates,
    bounds: { $gte: new Date(firstDay - dhakaOffsetMs), $lt: new Date(today + dayMs - dhakaOffsetMs) },
  };
}

export function dhakaDay(field: string) {
  return { $dateToString: { date: field, format: "%Y-%m-%d", timezone } };
}

export async function dailySales(db: Db, range: ReturnType<typeof dhakaRange>, scope: Filter<Order>) {
  const { dates, bounds } = range;
  const [totals] = await db.collection<Order>("orders").aggregate<Totals>([
    { $match: {
      ...scope,
      ...verifiedPaid,
      "checkout.paidAt": bounds,
    } },
    { $group: {
      _id: dhakaDay("$checkout.paidAt"),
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
  const daily = dates.map((date) => {
    const row = byDate.get(date);
    return {
      date,
      amount: row ? Number(row.amount.toString()) : 0,
      paidOrderCount: row?.paidOrderCount ?? 0,
    };
  });
  return {
    days: dates.length,
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    grossSalesBdt: totals ? Number(totals.amount.toString()) : 0,
    paidOrderCount: totals?.paidOrderCount ?? 0,
    daily,
  };
}
