import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const type = err instanceof Error && "type" in err ? err.type : undefined;
  if (type === "entity.parse.failed") {
    res.status(400).json({ message: "Invalid JSON body" });
    return;
  }
  if (type === "entity.too.large") {
    res.status(413).json({ message: "Request body too large" });
    return;
  }

  res.status(500).json({ message: "Internal server error" });
};
