import { json, Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { deleteImage, uploadImage } from "../../config/cloudinary.js";
import { parseImageUpload } from "../../middlewares/image-upload.js";
import { blockedStatuses, userCollection } from "../auth/roles.js";

const common = z.strictObject({
  name: z.string().trim().min(1).max(100).regex(/\p{L}/u).regex(/^[^\p{Cc}]+$/u),
  phone: z.string().trim().regex(/^(?:\+?\d{7,15})?$/),
  address: z.string().trim().max(300).regex(/^[^\p{Cc}]*$/u),
}).partial();
const seller = common.extend({
  businessName: z.string().trim().min(1).max(100).regex(/^[^\p{Cc}]+$/u).optional(),
  businessDescription: z.string().trim().max(1000).optional(),
});

type Account = z.infer<typeof seller> & {
  name: string;
  email: string;
  emailVerified: boolean;
  role: "buyer" | "seller";
  status?: string;
  image?: string | null;
  profileImagePublicId?: string;
  updatedAt: Date;
};

async function removePhoto(publicId?: string) {
  if (publicId?.startsWith("bechedaw/profiles/")) {
    await deleteImage(publicId).catch(() => console.error("Profile photo cleanup failed."));
  }
}

export function createProfileRouter(db: Db, frontendOrigin: string) {
  const router = Router();
  const users = db.collection<Account>(userCollection);
  const owner = (user: { id: string; role: Account["role"] }) => ({
    _id: new ObjectId(user.id), role: user.role, status: { $nin: blockedStatuses },
  });

  async function view(id: ObjectId, account: Account) {
    const { name, email, emailVerified, role, image, phone, address, businessName, businessDescription } = account;
    const profile = { name, email, emailVerified, role, image: image ?? null, phone: phone ?? "", address: address ?? "" };
    if (role !== "seller") return profile;
    const application = businessName === undefined || businessDescription === undefined
      ? await db.collection<{ businessName?: string; description?: string }>("sellerApplications")
        .findOne({ _id: id, status: "approved" }, { projection: { businessName: 1, description: 1 } })
      : null;
    return {
      ...profile,
      businessName: businessName ?? application?.businessName ?? "",
      businessDescription: businessDescription ?? application?.description ?? "",
    };
  }

  router.get("/", async (_req, res) => {
    const filter = owner(res.locals.user);
    const account = await users.findOne(filter);
    if (!account) return res.status(403).json({ message: "Profile unavailable." });
    res.json(await view(filter._id, account));
  });

  router.patch("/", (req, res, next) => {
    const origin = req.get("origin");
    if (origin && origin !== frontendOrigin) {
      res.status(403).json({ message: "Origin not allowed" });
      return;
    }
    next();
  }, json({ limit: "16kb" }), parseImageUpload, async (req, res) => {
    const filter = owner(res.locals.user);
    const input = (filter.role === "seller" ? seller : common).safeParse(req.body);
    if (!input.success || (!req.file && !Object.keys(input.data).length)) {
      res.status(400).json({ message: "Check your profile fields and try again." });
      return;
    }
    const photo = req.file ? await uploadImage(req.file.buffer, "profiles").catch(() => null) : undefined;
    if (photo === null) {
      res.status(502).json({ message: "Couldn’t upload your photo. Please try again." });
      return;
    }
    const changes = {
      ...input.data, updatedAt: new Date(),
      ...(photo && { image: photo.imageUrl, profileImagePublicId: photo.imagePublicId }),
    };
    const previous = await users.findOneAndUpdate(filter, { $set: changes }, { returnDocument: "before" })
      .catch(async (error) => {
        await removePhoto(photo?.imagePublicId);
        throw error;
      });
    if (!previous) {
      await removePhoto(photo?.imagePublicId);
      res.status(403).json({ message: "Profile unavailable." });
      return;
    }
    if (photo) await removePhoto(previous.profileImagePublicId);
    res.json(await view(filter._id, { ...previous, ...changes }));
  });
  return router;
}
