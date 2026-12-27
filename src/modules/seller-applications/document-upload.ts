import type { RequestHandler } from "express";
import multer from "multer";

const maxDocumentBytes = 4 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  // Multer signals LIMIT_FILE_SIZE when the stream reaches the limit.
  limits: { files: 1, fileSize: maxDocumentBytes + 1, fields: 2, fieldSize: 8192 },
}).single("document");

function validDocument({ mimetype, buffer }: Express.Multer.File) {
  switch (mimetype) {
    case "application/pdf":
      return /^%PDF-\d\.\d[\r\n]/.test(buffer.toString("latin1", 0, 12)) &&
        buffer.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF");
    case "image/jpeg":
      return buffer.length > 5 && buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) &&
        buffer.subarray(-2).equals(Buffer.from("ffd9", "hex"));
    case "image/png":
      return buffer.length >= 45 && buffer.subarray(0, 16).equals(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")) &&
        buffer.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex"));
    default:
      return false;
  }
}

export const parseDocument: RequestHandler = (req, res, next) => {
  if (!req.is("multipart/form-data")) {
    res.status(400).json({ message: "Submit the application with one supporting document." });
    return;
  }
  upload(req, res, (error: unknown) => {
    if ((error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") ||
      (req.file && req.file.size > maxDocumentBytes)) {
      res.status(413).json({ message: "The document must be 4 MiB or smaller." });
      return;
    }
    if (error || !req.file || !validDocument(req.file)) {
      res.status(400).json({ message: "Choose one valid PDF, JPEG or PNG document." });
      return;
    }
    next();
  });
};
