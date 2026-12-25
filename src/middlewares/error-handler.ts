import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  res.status(500).json({ message: "Internal server error" });
};
