import type { RequestHandler } from "express";
import multer from "multer";

const maxImageBytes = 4 * 1024 * 1024;
const multipart = multer({
  storage: multer.memoryStorage(),
  // Busboy signals the limit when the stream reaches it, so allow exactly 4 MiB.
  limits: { files: 1, fileSize: maxImageBytes + 1, fields: 6, fieldSize: 32 * 1024 },
}).single("image");

function validImage({ buffer, mimetype }: Express.Multer.File) {
  switch (mimetype) {
    case "image/jpeg":
      return buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case "image/png":
      return buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
    case "image/webp":
      return buffer.toString("latin1", 0, 4) === "RIFF" &&
        buffer.toString("latin1", 8, 12) === "WEBP" &&
        ["VP8 ", "VP8L", "VP8X"].includes(buffer.toString("latin1", 12, 16));
    default:
      return false;
  }
}

export const parseImageUpload: RequestHandler = (req, res, next) => {
  if (!req.is("multipart/form-data")) return next();
  multipart(req, res, (error: unknown) => {
    if (error || (req.file && req.file.size > maxImageBytes)) {
      const code = error instanceof multer.MulterError ? error.code : undefined;
      if (code === "LIMIT_FILE_SIZE" || (req.file && req.file.size > maxImageBytes)) {
        res.status(413).json({ message: "Image must be 4 MiB or smaller." });
      } else if (code === "LIMIT_FILE_COUNT" || code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({ message: "Use at most one file named image." });
      } else {
        res.status(400).json({ message: "Invalid multipart form data." });
      }
      return;
    }
    if (req.file && !validImage(req.file)) {
      res.status(400).json({ message: "Choose a valid JPEG, PNG, or WebP image." });
      return;
    }
    next();
  });
};
