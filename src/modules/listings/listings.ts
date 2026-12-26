import { ObjectId, type Db, type Filter, type WithId } from "mongodb";
import { userCollection } from "../auth/roles.js";
import { categories } from "../categories/categories.js";

type ListingInput = {
  title: string;
  description: string;
  price: number;
  condition: string;
  location: string;
  categoryId: ObjectId;
};

export const listingStatuses = ["pending", "approved", "rejected"] as const;
type ListingStatus = typeof listingStatuses[number];
type Decision = { decision: "approve" } | { decision: "reject"; reason: string };

type Listing = ListingInput & {
  sellerId: ObjectId;
  status: ListingStatus;
  moderation?: Decision & { reviewerId: ObjectId; reviewedAt: Date };
  createdAt: Date;
  updatedAt: Date;
};

const newestFirst = { createdAt: -1, _id: -1 } as const;

export async function ensureListingIndexes(db: Db) {
  await db.collection<Listing>("listings").createIndexes([
    { key: { sellerId: 1, ...newestFirst } },
    { key: { ...newestFirst } },
    { key: { status: 1, ...newestFirst } },
  ]);
}

function listingView(listing: WithId<Listing>) {
  return {
    id: listing._id.toHexString(),
    sellerId: listing.sellerId.toHexString(),
    categoryId: listing.categoryId.toHexString(),
    title: listing.title,
    description: listing.description,
    price: listing.price,
    condition: listing.condition,
    location: listing.location,
    status: listing.status,
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt,
  };
}

async function listPage(db: Db, filter: Filter<Listing>, page: number, limit: number) {
  const listings = db.collection<Listing>("listings");
  const [items, total] = await Promise.all([
    listings.find(filter).sort(newestFirst).skip((page - 1) * limit).limit(limit).toArray(),
    listings.countDocuments(filter),
  ]);
  return { items, page, limit, total };
}

export function sellerListings(db: Db) {
  const listings = db.collection<Listing>("listings");
  const categoryService = categories(db);

  async function create(sellerId: ObjectId, input: ListingInput) {
    const category = await categoryService.get(input.categoryId);
    if (!category?.active) return null;

    const now = new Date();
    const listing: Listing = {
      ...input,
      sellerId,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    const { insertedId } = await listings.insertOne(listing);
    return listingView({ ...listing, _id: insertedId });
  }

  async function list(sellerId: ObjectId, page: number, limit: number) {
    const result = await listPage(db, { sellerId }, page, limit);
    return { ...result, items: result.items.map(listingView) };
  }

  return { create, list };
}

export function adminListings(db: Db) {
  const listings = db.collection<Listing>("listings");

  async function reviewViews(rows: WithId<Listing>[]) {
    if (!rows.length) return [];
    const [sellers, categories] = await Promise.all([
      db.collection(userCollection).find(
        { _id: { $in: rows.map((row) => row.sellerId) } },
        { projection: { name: 1 } },
      ).toArray(),
      db.collection("categories").find(
        { _id: { $in: rows.map((row) => row.categoryId) } },
        { projection: { name: 1 } },
      ).toArray(),
    ]);
    const sellerNames = new Map(sellers.map((seller) => [seller._id.toHexString(), seller.name]));
    const categoryNames = new Map(categories.map((category) => [category._id.toHexString(), category.name]));
    return rows.map((row) => {
      const view = listingView(row);
      return {
        ...view,
        sellerName: sellerNames.get(view.sellerId) ?? null,
        categoryName: categoryNames.get(view.categoryId) ?? null,
        moderation: row.moderation
          ? { ...row.moderation, reviewerId: row.moderation.reviewerId.toHexString() }
          : null,
      };
    });
  }

  async function list(page: number, limit: number, status?: ListingStatus) {
    const result = await listPage(db, status ? { status } : {}, page, limit);
    return { ...result, items: await reviewViews(result.items) };
  }

  async function get(id: ObjectId) {
    const row = await listings.findOne({ _id: id });
    if (!row) return null;
    const [view] = await reviewViews([row]);
    return view;
  }

  async function moderate(id: ObjectId, reviewerId: ObjectId, input: Decision) {
    const status = input.decision === "approve" ? "approved" : "rejected";
    const reviewedAt = new Date();
    const updated = await listings.findOneAndUpdate(
      { _id: id, status: "pending" },
      { $set: { status, updatedAt: reviewedAt, moderation: { ...input, reviewerId, reviewedAt } } },
      { returnDocument: "after" },
    );
    const row = updated ?? await listings.findOne({ _id: id });
    if (!row) return null;
    if (row.status !== status) return "conflict";
    const [view] = await reviewViews([row]);
    return view;
  }

  return { list, get, moderate };
}
