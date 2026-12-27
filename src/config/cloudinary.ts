import { v2 as cloudinary } from "cloudinary";
import { z } from "zod";

const credentials = z.object({
  CLOUDINARY_CLOUD_NAME: z.string().trim().min(1),
  CLOUDINARY_API_KEY: z.string().trim().min(1),
  CLOUDINARY_API_SECRET: z.string().trim().min(1),
});

export type ListingImage = { imageUrl: string; imagePublicId: string };

function configureCloudinary() {
  const env = credentials.parse(process.env);
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export async function uploadImage(buffer: Buffer, folder: "listings" | "categories" | "profiles"): Promise<ListingImage> {
  configureCloudinary();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      resource_type: "image",
      folder: `bechedaw/${folder}`,
      allowed_formats: ["jpg", "jpeg", "png", "webp"],
      disable_promises: true,
    }, (error, result) => {
      if (error || !result?.secure_url || !result.public_id) {
        reject(new Error("Image upload failed"));
        return;
      }
      resolve({ imageUrl: result.secure_url, imagePublicId: result.public_id });
    });
    stream.once("error", reject);
    stream.end(buffer);
  });
}

export async function deleteImage(publicId: string) {
  configureCloudinary();
  const { result } = await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  if (result !== "ok" && result !== "not found") throw new Error("Image cleanup failed");
}
