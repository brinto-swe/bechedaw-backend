import { randomBytes } from "node:crypto";
import { Binary, MongoServerError, ObjectId, type Db } from "mongodb";
import { blockedStatuses, userCollection } from "../auth/roles.js";

type Application = {
  _id: ObjectId;
  status: "pending" | "approved" | "rejected";
  submittedAt: Date;
  businessName?: string;
  description?: string;
  document?: { content: Binary; mimeType: string };
  grants?: Record<string, { token: string; expiresAt: Date }>;
  rejectionReason?: string;
  rejectedBy?: ObjectId;
  rejectedAt?: Date;
  approvedBy?: ObjectId;
  approvedAt?: Date;
};

export function sellerApplications(db: Db) {
  // The applicant's user ID is also the application ID, enforcing one per user.
  const applications = db.collection<Application>("sellerApplications");
  const users = db.collection(userCollection);

  async function getStatus(id: ObjectId) {
    const application = await applications.findOne({ _id: id }, { projection: { status: 1, rejectionReason: 1 } });
    return { status: application?.status ?? null, rejectionReason: application?.rejectionReason ?? null };
  }

  async function submit(id: ObjectId, details: { businessName: string; description: string }, file: Express.Multer.File) {
    try {
      await applications.insertOne({
        _id: id, ...details, status: "pending", submittedAt: new Date(),
        document: { content: new Binary(file.buffer), mimeType: file.mimetype },
      });
      return { status: "pending", rejectionReason: null };
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return getStatus(id);
      throw error;
    }
  }

  async function listPending() {
    const pending = await applications.find({ status: "pending" }, {
      projection: { submittedAt: 1, businessName: 1, description: 1, "document.mimeType": 1 },
    })
      .sort({ submittedAt: 1, _id: 1 }).toArray();
    if (!pending.length) return [];
    const applicants = await users.find(
      { _id: { $in: pending.map(({ _id }) => _id) } },
      { projection: { name: 1, email: 1 } },
    ).toArray();
    const byId = new Map(applicants.map((user) => [user._id.toHexString(), user]));
    return pending.map(({ _id, submittedAt, businessName, description, document }) => {
      const id = _id.toHexString();
      const applicant = byId.get(id);
      return {
        id, submittedAt, name: applicant?.name, email: applicant?.email,
        businessName: businessName ?? null, description: description ?? null,
        documentType: document?.mimeType ?? null,
      };
    });
  }

  async function grantDocument(id: ObjectId, adminId: ObjectId) {
    const grant = { token: randomBytes(32).toString("hex"), expiresAt: new Date(Date.now() + 60_000) };
    const result = await applications.updateOne(
      { _id: id, status: "pending", "document.content": { $exists: true } },
      { $set: { [`grants.${adminId}`]: grant } },
    );
    return result.matchedCount ? grant : null;
  }

  async function takeDocument(id: ObjectId, adminId: ObjectId, token: string) {
    const key = `grants.${adminId}`;
    const application = await applications.findOneAndUpdate(
      { _id: id, status: "pending", [`${key}.token`]: token, [`${key}.expiresAt`]: { $gt: new Date() } },
      { $unset: { [key]: "" } },
      { projection: { document: 1 }, returnDocument: "before" },
    );
    return application?.document;
  }

  async function reject(id: ObjectId, adminId: ObjectId, reason: string) {
    const result = await applications.updateOne(
      { _id: id, status: "pending" },
      { $set: { status: "rejected", rejectedBy: adminId, rejectedAt: new Date(), rejectionReason: reason },
        $unset: { grants: "" } },
    );
    if (result.matchedCount) return "rejected";
    const existing = await getStatus(id);
    if (!existing.status) return "missing";
    return existing.status === "rejected" && existing.rejectionReason === reason ? "rejected" : "conflict";
  }

  async function approve(id: ObjectId, adminId: ObjectId) {
    return db.client.withSession((session) => session.withTransaction(async () => {
      const application = await applications.findOne({ _id: id }, { session, projection: { status: 1 } });
      if (!application) return "missing";
      if (application.status === "approved") return "approved";
      if (application.status !== "pending") return "conflict";

      const promoted = await users.updateOne(
        { _id: id, role: "buyer", accountIntent: "sell", status: { $nin: blockedStatuses } },
        { $set: { role: "seller" } },
        { session },
      );
      if (promoted.modifiedCount !== 1) return "conflict";

      const updated = await applications.updateOne(
        { _id: id, status: "pending" },
        { $set: { status: "approved", approvedBy: adminId, approvedAt: new Date() }, $unset: { grants: "" } },
        { session },
      );
      if (updated.modifiedCount !== 1) throw new Error("Application changed during approval.");
      return "approved";
    }));
  }

  return { getStatus, submit, listPending, grantDocument, takeDocument, approve, reject };
}
