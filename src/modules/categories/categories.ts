import { ObjectId, type Db, type WithId } from "mongodb";

type CategoryFields = {
  name: string;
  description: string;
  active: boolean;
};

type Category = CategoryFields & {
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

function summary({ _id, name, slug }: WithId<Category>) {
  return { id: _id.toHexString(), name, slug };
}

function adminView(category: WithId<Category>) {
  return { ...summary(category), description: category.description, active: category.active };
}

export function categories(db: Db) {
  const collection = db.collection<Category>("categories");

  async function listPublic() {
    const rows = await collection.find({ active: true }, { projection: { name: 1, slug: 1 } })
      .sort({ nameKey: 1 }).toArray();
    return rows.map(summary);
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

  async function create(fields: CategoryFields) {
    const slug = categoryKey(fields.name);
    const now = new Date();
    const category = { ...fields, slug, nameKey: slug, createdAt: now, updatedAt: now };
    const { insertedId } = await collection.insertOne(category);
    return adminView({ ...category, _id: insertedId });
  }

  async function update(id: ObjectId, fields: Partial<CategoryFields>) {
    const changes = {
      ...fields,
      ...(fields.name && { nameKey: categoryKey(fields.name) }),
      updatedAt: new Date(),
    };
    const row = await collection.findOneAndUpdate(
      { _id: id },
      { $set: changes },
      { returnDocument: "after" },
    );
    return row && adminView(row);
  }

  return { listPublic, listAdmin, findBySlug, get, create, update };
}
