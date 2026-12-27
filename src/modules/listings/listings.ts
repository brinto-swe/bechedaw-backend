import { ObjectId, type ClientSession, type Db, type Filter, type Sort, type WithId } from "mongodb";
import type { Order } from "../orders/orders.js";
import { literalSearch } from "../../validation.js";
import { deleteImage, uploadImage, type ListingImage } from "../../config/cloudinary.js";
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
type ListingStatus = typeof listingStatuses[number] | "sold" | "deleted";
type Decision = { decision: "approve" } | { decision: "reject"; reason: string };
type Moderation = Decision & { reviewerId: ObjectId; reviewedAt: Date };

type Listing = ListingInput & Partial<ListingImage> & {
  sellerId: ObjectId;
  sellerUnavailable?: boolean;
  isFeatured?: boolean;
  viewCount?: number;
  status: ListingStatus;
  moderation?: Moderation;
  moderationHistory?: Moderation[];
  deletedAt?: Date;
  orderRevision?: number;
  createdAt: Date;
  updatedAt: Date;
};

const newestFirst = { createdAt: -1, _id: -1 } as const;

const approvedListing = { status: "approved", sellerUnavailable: { $ne: true } } as const;

export function getApprovedListingForOrder(db: Db, id: ObjectId) {
  return db.collection<Listing>("listings").findOne(
    { _id: id, ...approvedListing },
    { projection: { sellerId: 1, title: 1, price: 1 } },
  );
}

// Order creation, checkout and seller mutations must contend on the same document.
// A transactional read alone allows a checkout to commit against an older snapshot.
export function lockApprovedListing(db: Db, session: ClientSession, id: ObjectId, snapshot?: Order) {
  return db.collection<Listing>("listings").findOneAndUpdate(
    {
      _id: id, ...approvedListing,
      ...(snapshot && { sellerId: snapshot.sellerId, price: snapshot.price, title: snapshot.listingTitle }),
    },
    { $inc: { orderRevision: 1 } },
    { session, projection: { sellerId: 1, title: 1, price: 1 } },
  );
}

export async function ensureListingIndexes(db: Db) {
  await db.collection<Listing>("listings").createIndexes([
    { key: { sellerId: 1, ...newestFirst } },
    { key: { ...newestFirst } },
    { key: { status: 1, ...newestFirst } },
    { key: { isFeatured: 1, ...newestFirst }, partialFilterExpression: { isFeatured: true } },
    { key: { status: 1, price: 1, _id: 1 } },
  ]);
}

function listingView(listing: WithId<Listing>) {
  return {
    id: listing._id.toHexString(),
    sellerId: listing.sellerId.toHexString(),
    categoryId: listing.categoryId.toHexString(),
    title: listing.title,
    imageUrl: listing.imageUrl,
    description: listing.description,
    price: listing.price,
    condition: listing.condition,
    location: listing.location,
    status: listing.status,
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt,
  };
}

async function listPage(db: Db, filter: Filter<Listing>, page: number, limit: number, sort: Sort = newestFirst) {
  const listings = db.collection<Listing>("listings");
  const [items, total] = await Promise.all([
    listings.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
    listings.countDocuments(filter),
  ]);
  return { items, page, limit, total };
}

export function sellerListings(db: Db) {
  const listings = db.collection<Listing>("listings");
  const categoryService = categories(db);

  async function create(sellerId: ObjectId, input: ListingInput, buffer?: Buffer) {
    const category = await categoryService.get(input.categoryId);
    if (!category?.active) return null;

    let image: ListingImage | undefined;
    if (buffer) {
      try {
        image = await uploadImage(buffer, "listings");
      } catch {
        return "upload-failed" as const;
      }
    }
    const now = new Date();
    const listing: Listing = {
      ...input,
      ...image,
      sellerId,
      status: "pending",
      isFeatured: false,
      createdAt: now,
      updatedAt: now,
    };
    let insertedId: ObjectId;
    try {
      ({ insertedId } = await listings.insertOne(listing));
    } catch (error) {
      if (image) {
        await deleteImage(image.imagePublicId).catch(() => {
          console.error("Listing image cleanup failed.");
        });
      }
      throw error;
    }
    return listingView({ ...listing, _id: insertedId });
  }

  async function list(sellerId: ObjectId, page: number, limit: number) {
    const result = await listPage(db, { sellerId, status: { $ne: "deleted" } }, page, limit);
    return { ...result, items: result.items.map(listingView) };
  }

  async function get(sellerId: ObjectId, id: ObjectId) {
    const row = await listings.findOne({ _id: id, sellerId, status: { $ne: "deleted" } });
    if (row?.sellerUnavailable) return "suspended" as const;
    return row && listingView(row);
  }

  async function change(sellerId: ObjectId, id: ObjectId, changes?: Partial<ListingInput>) {
    const orders = db.collection<Order>("orders");
    return db.client.withSession((session) => session.withTransaction(async () => {
      const owner = { _id: id, sellerId };
      const row = await listings.findOne(owner, { session });
      if (!row || row.status === "deleted") return null;
      if (row.sellerUnavailable) return "suspended" as const;
      if (row.status === "sold") return "sold" as const;
      if (await orders.findOne({ listingId: id, "checkout.active": true }, { session, projection: { _id: 1 } })) {
        return "checkout" as const;
      }
      if (changes) {
        const category = await db.collection("categories").findOne(
          { _id: changes.categoryId ?? row.categoryId, active: true }, { session, projection: { _id: 1 } },
        );
        if (!category) return "category" as const;
        const changed = (Object.keys(changes) as (keyof ListingInput)[]).some((key) =>
          key === "categoryId" ? !row.categoryId.equals(changes.categoryId) : changes[key] !== row[key]);
        if (!changed) return listingView(row);
      }

      const now = new Date();
      const updated = await listings.findOneAndUpdate(
        { ...owner, status: row.status, sellerUnavailable: { $ne: true } },
        changes ? {
          $set: { ...changes, status: "pending", isFeatured: false, updatedAt: now },
          ...(row.moderation && { $push: { moderationHistory: row.moderation }, $unset: { moderation: "" } }),
        } : { $set: { status: "deleted", isFeatured: false, deletedAt: now, updatedAt: now } },
        { session, returnDocument: "after" },
      );
      if (!updated) return "conflict" as const;
      // Free the pending-order uniqueness slot without changing any purchase snapshots.
      await orders.updateMany(
        { listingId: id, status: "pending", paymentStatus: "unpaid", "checkout.active": { $ne: true } },
        { $set: { status: "superseded", updatedAt: now } }, { session },
      );
      return listingView(updated);
    }));
  }

  return { create, list, get, change };
}

async function listingNames(db: Db, rows: WithId<Listing>[]) {
  if (!rows.length) return [];
  const [sellers, categories] = await Promise.all([
    db.collection(userCollection).find(
      { _id: { $in: rows.map((row) => row.sellerId) } },
      { projection: { name: 1 } },
    ).toArray(),
    db.collection<{ name: string; slug: string }>("categories").find(
      { _id: { $in: rows.map((row) => row.categoryId) } },
      { projection: { name: 1, slug: 1 } },
    ).toArray(),
  ]);
  const sellerNames = new Map(sellers.map((seller) => [seller._id.toHexString(), seller.name]));
  const byCategory = new Map(categories.map((category) => [category._id.toHexString(), category]));
  return rows.map((row) => {
    const category = byCategory.get(row.categoryId.toHexString());
    return {
      row,
      sellerName: sellerNames.get(row.sellerId.toHexString()) ?? null,
      categoryName: category?.name ?? null,
      categorySlug: category?.slug ?? null,
    };
  });
}

export function adminListings(db: Db) {
  const listings = db.collection<Listing>("listings");
  const decisionView = (entry: Moderation) => ({ ...entry, reviewerId: entry.reviewerId.toHexString() });

  async function reviewViews(rows: WithId<Listing>[]) {
    return (await listingNames(db, rows)).map(({ row, sellerName, categoryName }) => {
      const canFeature = row.status === approvedListing.status && !row.sellerUnavailable;
      return {
        ...listingView(row),
        canFeature,
        isFeatured: canFeature && row.isFeatured === true,
        sellerName,
        categoryName,
        moderation: row.moderation ? decisionView(row.moderation) : null,
        moderationHistory: (row.moderationHistory ?? []).map(decisionView),
      };
    });
  }

  async function list(page: number, limit: number, status?: ListingStatus) {
    const result = await listPage(db, { status: status ?? { $ne: "deleted" } }, page, limit);
    return { ...result, items: await reviewViews(result.items) };
  }

  async function get(id: ObjectId) {
    const row = await listings.findOne({ _id: id, status: { $ne: "deleted" } });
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
    if (!row || row.status === "deleted") return null;
    if (row.status !== status) return "conflict";
    const [view] = await reviewViews([row]);
    return view;
  }

  async function setFeatured(id: ObjectId, isFeatured: boolean) {
    const row = await listings.findOneAndUpdate(
      { _id: id, ...approvedListing },
      { $set: { isFeatured } },
      { returnDocument: "after" },
    );
    if (!row) {
      const existing = await listings.findOne({ _id: id, status: { $ne: "deleted" } }, { projection: { _id: 1 } });
      return existing ? "conflict" : null;
    }
    return { id: row._id.toHexString(), isFeatured: row.isFeatured };
  }

  return { list, get, moderate, setFeatured };
}

const publicSort = {
  newest: newestFirst,
  "price-asc": { price: 1, _id: 1 },
  "price-desc": { price: -1, _id: -1 },
} as const;

type PublicQuery = {
  page: number;
  limit: number;
  sort: keyof typeof publicSort;
  search?: string;
  featured?: boolean;
  category?: string;
  condition?: string;
  location?: string;
  minPrice?: number;
  maxPrice?: number;
};

async function publicViews(db: Db, rows: WithId<Listing>[]) {
  return (await listingNames(db, rows)).map(({ row, sellerName, categoryName, categorySlug }) => ({
    id: row._id.toHexString(),
    title: row.title,
    isFeatured: row.isFeatured === true,
    imageUrl: row.imageUrl,
    description: row.description,
    price: row.price,
    condition: row.condition,
    location: row.location,
    createdAt: row.createdAt,
    sellerName,
    categoryName,
    categorySlug,
  }));
}

function approvedSearch(terms: string[]): Filter<Listing> {
  if (!terms.length) return { ...approvedListing };
  const text = new RegExp(terms.map(literalSearch).join("|"), "i");
  return { ...approvedListing, $or: [{ title: text }, { description: text }] };
}

export function publicListings(db: Db) {
  async function filters() {
    const collection = db.collection<Listing>("listings");
    const visible = approvedSearch([]);
    const [conditions, locations] = await Promise.all([
      collection.distinct("condition", visible),
      collection.distinct("location", visible),
    ]);
    return { conditions, locations };
  }

  async function assistantCandidates(terms: string[]) {
    if (!terms.length) return [];
    const rows = await db.collection<Listing>("listings")
      .find(approvedSearch(terms), { projection: { title: 1, price: 1, condition: 1, location: 1 } })
      .sort(newestFirst).limit(5).toArray();
    return rows.map(({ _id, title, price, condition, location }) => ({
      id: _id.toHexString(), title, price, condition, location,
    }));
  }

  async function forWishlist(ids: ObjectId[]) {
    const rows = await db.collection<Listing>("listings").find({
      _id: { $in: ids }, status: { $in: ["approved", "sold"] },
    }).toArray();
    const sold = new Set(rows.filter((row) => row.status === "sold").map((row) => row._id.toHexString()));
    const views = await publicViews(db, rows.filter((row) => row.status === "approved" && !row.sellerUnavailable));
    const available = new Map(views.map((view) => [view.id, view]));
    return ids.map((id) => {
      const listingId = id.toHexString();
      const listing = available.get(listingId);
      if (listing) return { listingId, availability: "available", ...listing };
      return { listingId, availability: sold.has(listingId) ? "sold" : "unavailable" };
    });
  }

  async function list(query: PublicQuery) {
    const { page, limit, search, category, condition, location, minPrice, maxPrice, sort, featured } = query;
    const filter = approvedSearch(search ? [search] : []);
    if (featured !== undefined) filter.isFeatured = featured ? true : { $ne: true };
    if (category) {
      const match = await categories(db).findBySlug(category);
      if (!match) return { items: [], page, limit, total: 0 };
      filter.categoryId = match._id;
    }
    if (condition) filter.condition = new RegExp("^" + literalSearch(condition) + "$", "i");
    if (location) filter.location = new RegExp("^" + literalSearch(location) + "$", "i");
    if (minPrice !== undefined || maxPrice !== undefined) {
      filter.price = {
        ...(minPrice !== undefined && { $gte: minPrice }),
        ...(maxPrice !== undefined && { $lte: maxPrice }),
      };
    }
    const result = await listPage(db, filter, page, limit, publicSort[sort]);
    return { ...result, items: await publicViews(db, result.items) };
  }

  async function get(id: ObjectId) {
    const row = await db.collection<Listing>("listings").findOne({ _id: id, ...approvedSearch([]) });
    if (!row) return null;
    const [[view], [sellerRating]] = await Promise.all([
      publicViews(db, [row]),
      db.collection("reviews").aggregate<{ average: number; count: number }>([
        { $match: { sellerId: row.sellerId, status: "approved", publicConsent: true } },
        { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } },
        { $project: { _id: 0, average: 1, count: 1 } },
      ]).toArray(),
    ]);
    return { ...view, sellerRating: sellerRating ?? null, viewCount: row.viewCount };
  }

  return { list, get, filters, forWishlist, assistantCandidates };
}
