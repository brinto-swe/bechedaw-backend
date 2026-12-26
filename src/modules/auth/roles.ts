import { z } from "zod";

export const roles = ["buyer", "seller", "admin"] as const;
export const roleSchema = z.enum(roles);
export type Role = z.infer<typeof roleSchema>;

// Better Auth's MongoDB adapter uses the singular model name by default.
export const userCollection = "user";

export const blockedStatuses = ["banned", "suspended"];

export function isBanned(status: unknown) {
  return typeof status === "string" && blockedStatuses.includes(status);
}
