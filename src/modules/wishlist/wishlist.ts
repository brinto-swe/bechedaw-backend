import { MongoServerError, type Db, type ObjectId } from "mongodb";
import { getApprovedListingForOrder, publicListings } from "../listings/listings.js";

type SavedListing = { buyerId: ObjectId; listingId: ObjectId; createdAt: Date };
const newestFirst = { createdAt: -1, _id: -1 } as const;

export async function ensureWishlistIndexes(db: Db) {
  await db.collection<SavedListing>("wishlist").createIndexes([
    { key: { buyerId: 1, listingId: 1 }, unique: true },
    { key: { buyerId: 1, ...newestFirst } },
  ]);
}

export function buyerWishlist(db: Db) {
  const collection = db.collection<SavedListing>("wishlist");
  const listings = publicListings(db);

  async function list(buyerId: ObjectId, page: number, limit: number) {
    const [rows, total] = await Promise.all([
      collection.find({ buyerId }).sort(newestFirst).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments({ buyerId }),
    ]);
    const items = await listings.forWishlist(rows.map((row) => row.listingId));
    return { items, page, limit, total };
  }

  async function isSaved(buyerId: ObjectId, listingId: ObjectId) {
    return !!await collection.findOne({ buyerId, listingId }, { projection: { _id: 1 } });
  }

  async function save(buyerId: ObjectId, listingId: ObjectId) {
    if (!await getApprovedListingForOrder(db, listingId)) return false;
    const filter = { buyerId, listingId };
    try {
      await collection.updateOne(filter, { $setOnInsert: { createdAt: new Date() } }, { upsert: true });
    } catch (error) {
      // A concurrent upsert may already have inserted this pair.
      if (!(error instanceof MongoServerError && error.code === 11000) || !await isSaved(buyerId, listingId)) {
        throw error;
      }
    }
    return true;
  }

  async function remove(buyerId: ObjectId, listingId: ObjectId) {
    await collection.deleteOne({ buyerId, listingId });
  }

  return { list, isSaved, save, remove };
}
