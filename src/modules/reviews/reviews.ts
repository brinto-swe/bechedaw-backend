import { MongoServerError, type Db, type ObjectId } from "mongodb";
import { verifiedPaid, type Order } from "../orders/orders.js";

type Review = {
  orderId: ObjectId;
  buyerId: ObjectId;
  sellerId: ObjectId;
  listingId: ObjectId;
  listingTitle: string;
  rating: number;
  comment: string;
  createdAt: Date;
};

export async function ensureReviewIndexes(db: Db) {
  await db.collection<Review>("reviews").createIndexes([
    { key: { orderId: 1 }, unique: true },
    { key: { sellerId: 1, createdAt: -1, _id: -1 } },
  ]);
}

function reviewView(review: Review) {
  return { rating: review.rating, comment: review.comment, createdAt: review.createdAt };
}

export function reviews(db: Db) {
  const collection = db.collection<Review>("reviews");
  const orders = db.collection<Order>("orders");

  async function create(buyerId: ObjectId, orderId: ObjectId, input: Pick<Review, "rating" | "comment">) {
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
      createdAt: new Date(),
    };
    try {
      await collection.insertOne(review);
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return "duplicate";
      throw error;
    }
    return reviewView(review);
  }

  async function forOrder(buyerId: ObjectId, orderId: ObjectId) {
    const review = await collection.findOne({ buyerId, orderId });
    return review && reviewView(review);
  }

  async function list(sellerId: ObjectId, page: number, limit: number) {
    const [result] = await collection.aggregate<{
      items: Pick<Review, "rating" | "comment" | "listingTitle" | "createdAt">[];
      ratings: { _id: number; count: number }[];
    }>([
      { $match: { sellerId } },
      { $sort: { createdAt: -1, _id: -1 } },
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

  return { create, forOrder, list };
}
