import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { z } from "zod";
import type { createDatabase } from "../../config/database.js";
import type { readEnv } from "../../config/env.js";
import { userCollection } from "./roles.js";

export function createAuth(
  env: ReturnType<typeof readEnv>,
  { client, db }: ReturnType<typeof createDatabase>,
) {
  return betterAuth({
    database: mongodbAdapter(db, { client }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    trustedOrigins: [env.FRONTEND_ORIGIN],
    user: {
      modelName: userCollection,
      additionalFields: {
        role: {
          type: "string",
          input: false,
          required: false,
          defaultValue: "buyer",
        },
        // A preference for onboarding only. It does not grant permissions.
        accountIntent: {
          type: "string",
          required: false,
          validator: { input: z.enum(["buy", "sell"]) },
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
      },
    },
  });
}
