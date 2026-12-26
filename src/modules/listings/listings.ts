import { ObjectId, type Db, type WithId } from "mongodb";
import { categories } from "../categories/categories.js";

type ListingInput = {
  title: string;
  description: string;
  price: number;
  condition: string;
  location: string;
  categoryId: ObjectId;
};

type Listing = ListingInput & {
  sellerId: ObjectId;
  status: "pending";
  createdAt: Date;
  updatedAt: Date;
};

const newestFirst = { createdAt: -1, _id: -1 } as const;

export async function ensureListingIndexes(db: Db) {
  await db.collection<Listing>("listings").createIndex({ sellerId: 1, ...newestFirst });
}

function listingView({ _id, sellerId, categoryId, ...listing }: WithId<Listing>) {
  return {
    ...listing,
    id: _id.toHexString(),
    sellerId: sellerId.toHexString(),
    categoryId: categoryId.toHexString(),
  };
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
    const filter = { sellerId };
    const [items, total] = await Promise.all([
      listings.find(filter).sort(newestFirst).skip((page - 1) * limit).limit(limit).toArray(),
      listings.countDocuments(filter),
    ]);
    return { items: items.map(listingView), page, limit, total };
  }

  return { create, list };
}
