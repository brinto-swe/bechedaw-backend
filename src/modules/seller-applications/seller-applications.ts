import { ObjectId, type Db } from "mongodb";
import { blockedStatuses, userCollection } from "../auth/roles.js";

type Application = {
  _id: ObjectId;
  status: "pending" | "approved";
  submittedAt: Date;
  approvedBy?: ObjectId;
  approvedAt?: Date;
};

export function sellerApplications(db: Db) {
  // The applicant's user ID is also the application ID, enforcing one per user.
  const applications = db.collection<Application>("sellerApplications");
  const users = db.collection(userCollection);

  async function getStatus(id: ObjectId) {
    const application = await applications.findOne({ _id: id }, { projection: { status: 1 } });
    return application?.status ?? null;
  }

  async function submit(id: ObjectId) {
    const application = await applications.findOneAndUpdate(
      { _id: id },
      { $setOnInsert: { status: "pending", submittedAt: new Date() } },
      { upsert: true, returnDocument: "after" },
    );
    if (!application) throw new Error("Application was not saved.");
    return application.status;
  }

  async function listPending() {
    const pending = await applications.find({ status: "pending" })
      .sort({ submittedAt: 1, _id: 1 }).toArray();
    if (!pending.length) return [];
    const applicants = await users.find(
      { _id: { $in: pending.map(({ _id }) => _id) } },
      { projection: { name: 1, email: 1 } },
    ).toArray();
    const byId = new Map(applicants.map((user) => [user._id.toHexString(), user]));
    return pending.map(({ _id, submittedAt }) => {
      const id = _id.toHexString();
      const applicant = byId.get(id);
      return { id, submittedAt, name: applicant?.name, email: applicant?.email };
    });
  }

  async function approve(id: ObjectId, adminId: ObjectId) {
    return db.client.withSession((session) => session.withTransaction(async () => {
      const application = await applications.findOne({ _id: id }, { session });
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
        { $set: { status: "approved", approvedBy: adminId, approvedAt: new Date() } },
        { session },
      );
      if (updated.modifiedCount !== 1) throw new Error("Application changed during approval.");
      return "approved";
    }));
  }

  return { getStatus, submit, listPending, approve };
}
