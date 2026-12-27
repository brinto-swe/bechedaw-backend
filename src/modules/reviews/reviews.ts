import { MongoServerError, type Db, type Filter, type ObjectId, type WithId } from "mongodb";
import { userCollection } from "../auth/roles.js";
import { verifiedPaid, type Order } from "../orders/orders.js";

export const reviewStatuses = ["pending", "approved", "hidden"] as const;
type ReviewStatus = typeof reviewStatuses[number];
const newestFirst = { createdAt: -1, _id: -1 } as const;

type Review = {
  orderId: ObjectId;
  buyerId: ObjectId;
  sellerId: ObjectId;
  listingId: ObjectId;
  listingTitle: string;
  rating: number;
  comment: string;
  publicConsent?: boolean;
  createdAt: Date;
  status?: ReviewStatus;
  moderation?: { reviewerId: ObjectId; reviewedAt: Date };
};

export async function ensureReviewIndexes(db: Db) {
  await db.collection<Review>("reviews").createIndexes([
    { key: { orderId: 1 }, unique: true },
    { key: { sellerId: 1, ...newestFirst } },
    { key: newestFirst },
    { key: { status: 1, publicConsent: 1, ...newestFirst } },
  ]);
}

function reviewView(review: Review) {
  return { rating: review.rating, comment: review.comment, createdAt: review.createdAt };
}

function buyerReviewView(review: Review) {
  return { ...reviewView(review), publicConsent: review.publicConsent === true };
}

export async function reviewHighlights(db: Db) {
  const highlights = await db.collection<Review>("reviews").find(
    { status: "approved", publicConsent: true, comment: /\S/ },
    { projection: { _id: 0, rating: 1, comment: 1 } },
  ).sort(newestFirst).limit(3).toArray();
  if (highlights.length) return highlights;

  const samples = await db.collection<{ rating: number; comment: string }>("sampleReviews").find(
    { rating: { $in: [1, 2, 3, 4, 5] }, comment: /\S/ },
    { projection: { _id: 0, rating: 1, comment: 1 } },
  ).sort({ _id: 1 }).limit(3).toArray();
  return samples.map(({ rating, comment }) => ({ rating, comment, sample: true }));
}

export function reviews(db: Db) {
  const collection = db.collection<Review>("reviews");
  const orders = db.collection<Order>("orders");

  async function create(buyerId: ObjectId, orderId: ObjectId, input: Pick<Review, "rating" | "comment" | "publicConsent">) {
    const order = await orders.findOne(
      { _id: orderId, buyerId },
      { projection: { sellerId: 1, listingId: 1, listingTitle: 1, status: 1, paymentStatus: 1,
        "checkout.state": 1, "checkout.paidAt": 1, "checkout.validationId": 1 } },
    );
    if (!order) return "missing";
    const checkout = order.checkout;
    if (order.status !== verifiedPaid.status || order.paymentStatus !== verifiedPaid.paymentStatus ||
      checkout?.state !== verifiedPaid["checkout.state"] || !(checkout.paidAt instanceof Date) ||
      !checkout.validationId?.trim()) {
      return "ineligible";
    }

    const review: Review = {
      orderId,
      buyerId,
      sellerId: order.sellerId,
      listingId: order.listingId,
      listingTitle: order.listingTitle,
      rating: input.rating,
      comment: input.comment,
      publicConsent: input.publicConsent === true,
      createdAt: new Date(),
      status: "pending",
    };
    try {
      await collection.insertOne(review);
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return "duplicate";
      throw error;
    }
    return buyerReviewView(review);
  }

  async function forOrder(buyerId: ObjectId, orderId: ObjectId) {
    const review = await collection.findOne({ buyerId, orderId });
    return review && buyerReviewView(review);
  }

  async function withdrawConsent(buyerId: ObjectId, orderId: ObjectId) {
    const review = await collection.findOneAndUpdate(
      { buyerId, orderId },
      { $set: { publicConsent: false } },
      { returnDocument: "after" },
    );
    return review && buyerReviewView(review);
  }

  async function list(sellerId: ObjectId, page: number, limit: number) {
    const [result] = await collection.aggregate<{
      items: Pick<Review, "rating" | "comment" | "listingTitle" | "createdAt">[];
      ratings: { _id: number; count: number }[];
    }>([
      { $match: { sellerId, status: { $ne: "hidden" } } },
      { $sort: newestFirst },
      { $facet: {
        items: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          { $project: { _id: 0, rating: 1, comment: 1, listingTitle: 1, createdAt: 1 } },
        ],
        ratings: [{ $group: { _id: "$rating", count: { $sum: 1 } } }],
      } },
    ]).toArray();
    const ratingCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let total = 0;
    let stars = 0;
    for (const { _id, count } of result.ratings) {
      ratingCounts[_id] = count;
      total += count;
      stars += _id * count;
    }
    return {
      items: result.items,
      page,
      limit,
      total,
      summary: { averageRating: total ? stars / total : 0, ratingCounts },
    };
  }

  return { create, forOrder, withdrawConsent, list };
}

export function adminReviews(db: Db) {
  const collection = db.collection<Review>("reviews");
  const users = db.collection<{ name: string }>(userCollection);

  async function views(rows: WithId<Review>[]) {
    const ids = rows.flatMap(({ buyerId, sellerId }) => [buyerId, sellerId]);
    const accounts = await users.find({ _id: { $in: ids } }, { projection: { name: 1 } }).toArray();
    const names = new Map(accounts.map(({ _id, name }) => [_id.toHexString(), name]));
    return rows.map((row) => ({
      ...reviewView(row),
      id: row._id.toHexString(),
      orderId: row.orderId.toHexString(),
      listingId: row.listingId.toHexString(),
      listingTitle: row.listingTitle,
      reviewerName: names.get(row.buyerId.toHexString()) ?? null,
      sellerName: names.get(row.sellerId.toHexString()) ?? null,
      status: row.status ?? "pending",
      moderation: row.moderation ? {
        reviewerId: row.moderation.reviewerId.toHexString(),
        reviewedAt: row.moderation.reviewedAt,
      } : null,
    }));
  }

  async function list(page: number, limit: number, rating?: number, status?: ReviewStatus) {
    const filter: Filter<Review> = {};
    if (rating) filter.rating = rating;
    if (status === "pending") {
      filter.$or = [{ status }, { status: { $exists: false } }];
    } else if (status) {
      filter.status = status;
    }
    const [rows, total] = await Promise.all([
      collection.find(filter).sort(newestFirst).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments(filter),
    ]);
    return { items: await views(rows), page, limit, total };
  }

  async function get(id: ObjectId) {
    const row = await collection.findOne({ _id: id });
    if (!row) return null;
    const [view] = await views([row]);
    return view;
  }

  async function moderate(id: ObjectId, reviewerId: ObjectId, decision: "approve" | "hide") {
    const status = decision === "approve" ? "approved" : "hidden";
    const updated = await collection.findOneAndUpdate(
      { _id: id, status: { $ne: status } },
      { $set: { status, moderation: { reviewerId, reviewedAt: new Date() } } },
      { returnDocument: "after" },
    );
    if (!updated) return get(id);
    const [view] = await views([updated]);
    return view;
  }

  return { list, get, moderate };
}
