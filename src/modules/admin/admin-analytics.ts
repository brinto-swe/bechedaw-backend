import type { Db } from "mongodb";
import { userCollection } from "../auth/roles.js";
import { dailySales, dhakaDay, dhakaRange } from "../orders/daily-sales.js";
import type { Order } from "../orders/orders.js";

async function statusCounts(db: Db, collection: string) {
  const rows = await db.collection(collection).aggregate<{ _id: string; count: number }>([
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]).toArray();
  return {
    total: rows.reduce((total, row) => total + row.count, 0),
    counts: new Map(rows.map((row) => [row._id, row.count])),
  };
}

export async function adminAnalytics(db: Db, days: number, now = new Date()) {
  const range = dhakaRange(days, now);
  const users = db.collection(userCollection);
  const orders = db.collection<Order>("orders");
  const [userCount, sellers, listings, allOrders, sellerApplications, created, sales] = await Promise.all([
    users.countDocuments(),
    users.countDocuments({ role: "seller" }),
    statusCounts(db, "listings"),
    statusCounts(db, "orders"),
    db.collection("sellerApplications").countDocuments({ status: "pending" }),
    orders.aggregate<{ _id: { date: string; status: Order["status"] }; count: number }>([
      { $match: { createdAt: range.bounds } },
      { $group: { _id: { date: dhakaDay("$createdAt"), status: "$status" }, count: { $sum: 1 } } },
    ]).toArray(),
    dailySales(db, range, {}),
  ]);

  const listingStatus = {
    pending: listings.counts.get("pending") ?? 0,
    approved: listings.counts.get("approved") ?? 0,
    rejected: listings.counts.get("rejected") ?? 0,
    sold: listings.counts.get("sold") ?? 0,
  };
  const orderStatus = { pending: 0, paid: 0, superseded: 0 };
  const ordersByDate = new Map<string, number>();
  for (const { _id, count } of created) {
    orderStatus[_id.status] += count;
    ordersByDate.set(_id.date, (ordersByDate.get(_id.date) ?? 0) + count);
  }

  return {
    lifetime: { users: userCount, sellers, listings: listings.total, orders: allOrders.total },
    listingStatus,
    pending: { sellerApplications, listings: listingStatus.pending, orders: allOrders.counts.get("pending") ?? 0 },
    range: {
      days: sales.days,
      startDate: sales.startDate,
      endDate: sales.endDate,
      orderCount: created.reduce((total, row) => total + row.count, 0),
      orderStatus,
      paidOrderCount: sales.paidOrderCount,
      grossSalesBdt: sales.grossSalesBdt,
      daily: sales.daily.map(({ date, amount, paidOrderCount }) => ({
        date,
        orderCount: ordersByDate.get(date) ?? 0,
        paidOrderCount,
        grossSalesBdt: amount,
      })),
    },
  };
}
