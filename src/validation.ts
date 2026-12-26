import { ObjectId } from "mongodb";
import { z } from "zod";

const positiveInteger = z.string().regex(/^[1-9]\d*$/).transform(Number);
const maxLimit = 100;

export const dateRangeQuery = z.strictObject({
  days: positiveInteger.pipe(z.int().max(90)).default(30),
});

export function literalSearch(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const pagination = z.strictObject({
  page: positiveInteger.pipe(z.int().max(Math.floor(Number.MAX_SAFE_INTEGER / maxLimit))).default(1),
  limit: positiveInteger.pipe(z.int().max(maxLimit)).default(20),
});

export const objectId = z.string().refine((id) => ObjectId.isValid(id)).transform((id) => new ObjectId(id));
