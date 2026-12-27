import { ObjectId, type Db, type WithId } from "mongodb";
import { deleteImage, uploadImage, type ListingImage } from "../../config/cloudinary.js";

type CategoryFields = {
  name: string;
  description: string;
  active: boolean;
};

type Category = CategoryFields & Partial<ListingImage> & {
  nameKey: string;
  slug: string;
  createdAt: Date;
  updatedAt: Date;
};

export function categoryKey(name: string) {
  return name.normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

export async function ensureCategoryIndexes(db: Db) {
  await db.collection<Category>("categories").createIndexes([
    { key: { slug: 1 }, unique: true },
    { key: { nameKey: 1 }, unique: true },
  ]);
}

function summary({ _id, name, slug, imageUrl }: WithId<Category>) {
  return { id: _id.toHexString(), name, slug, imageUrl };
}

export class CategoryImageError extends Error {}

async function upload(buffer?: Buffer) {
  if (!buffer) return;
  try {
    return await uploadImage(buffer, "categories");
  } catch {
    throw new CategoryImageError();
  }
}

async function cleanup(publicId?: string) {
  if (publicId) await deleteImage(publicId).catch(() => console.error("Category image cleanup failed."));
}

function adminView(category: WithId<Category>) {
  return { ...summary(category), description: category.description, active: category.active };
}

export function categories(db: Db) {
  const collection = db.collection<Category>("categories");

  async function listPublic() {
    const rows = await collection.find({ active: true }, { projection: { name: 1, slug: 1, imageUrl: 1 } })
      .sort({ nameKey: 1 }).toArray();
    if (!rows.length) return [];
    const totals = await db.collection("listings").aggregate<{ _id: ObjectId; count: number }>([
      { $match: { categoryId: { $in: rows.map(({ _id }) => _id) }, status: "approved", sellerUnavailable: { $ne: true } } },
      { $group: { _id: "$categoryId", count: { $sum: 1 } } },
    ]).toArray();
    const counts = new Map(totals.map(({ _id, count }) => [_id.toHexString(), count]));
    return rows.map((row) => ({ ...summary(row), listingCount: counts.get(row._id.toHexString()) ?? 0 }));
  }

  async function listAdmin() {
    const rows = await collection.find().sort({ nameKey: 1 }).toArray();
    return rows.map(adminView);
  }

  async function findBySlug(slug: string) {
    return collection.findOne({ slug }, { projection: { _id: 1 } });
  }

  async function get(id: ObjectId) {
    const row = await collection.findOne({ _id: id });
    return row && adminView(row);
  }

  async function create(fields: CategoryFields, buffer?: Buffer) {
    const slug = categoryKey(fields.name);
    const now = new Date();
    const image = await upload(buffer);
    const category = { ...fields, ...image, slug, nameKey: slug, createdAt: now, updatedAt: now };
    try {
      const { insertedId } = await collection.insertOne(category);
      return adminView({ ...category, _id: insertedId });
    } catch (error) {
      await cleanup(image?.imagePublicId);
      throw error;
    }
  }

  async function update(id: ObjectId, fields: Partial<CategoryFields>, buffer?: Buffer, removeImage = false) {
    const image = await upload(buffer);
    const changes = {
      ...fields,
      ...image,
      ...(fields.name && { nameKey: categoryKey(fields.name) }),
      updatedAt: new Date(),
    };
    // Read the replaced image atomically so concurrent edits clean up only their own predecessor.
    const previous = await collection.findOneAndUpdate(
      { _id: id },
      { $set: changes, ...(removeImage && { $unset: { imageUrl: "", imagePublicId: "" } }) },
      { returnDocument: "before" },
    ).catch(async (error) => {
      await cleanup(image?.imagePublicId);
      throw error;
    });
    if (!previous) {
      await cleanup(image?.imagePublicId);
      return null;
    }
    if (image || removeImage) await cleanup(previous.imagePublicId);
    return adminView({ ...previous, ...changes, ...(removeImage && { imageUrl: undefined }) });
  }

  return { listPublic, listAdmin, findBySlug, get, create, update };
}
