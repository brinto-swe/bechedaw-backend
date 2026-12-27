import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins/jwt";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createDatabase } from "../../config/database.js";
import type { readEnv } from "../../config/env.js";
import { isBanned, userCollection } from "./roles.js";

export const jwtAlgorithm = "ES256";
export const jwtAudience = "bechedaw-api";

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
    plugins: [jwt({
      disableSettingJwtHeader: true,
      jwks: { keyPairConfig: { alg: jwtAlgorithm } },
      jwt: {
        issuer: env.BETTER_AUTH_URL,
        audience: jwtAudience,
        expirationTime: "5m",
        definePayload: ({ session }) => ({ sid: session.id }),
      },
    })],
    databaseHooks: {
      session: {
        create: {
          async before(session, ctx) {
            // Signup can create the user and session in the same Better Auth transaction.
            const user = ctx
              ? await ctx.context.internalAdapter.findUserById(session.userId)
              : await db.collection(userCollection).findOne({ _id: new ObjectId(session.userId) });
            if (!user) throw new APIError("UNAUTHORIZED", { message: "Account unavailable." });
            if ("status" in user && isBanned(user.status)) {
              throw new APIError("FORBIDDEN", { code: "BANNED_USER", message: "Your account has been banned." });
            }
          },
        },
      },
    },
    user: {
      modelName: userCollection,
      additionalFields: {
        phone: { type: "string", input: false, returned: false, required: false },
        address: { type: "string", input: false, returned: false, required: false },
        businessName: { type: "string", input: false, returned: false, required: false },
        businessDescription: { type: "string", input: false, returned: false, required: false },
        profileImagePublicId: { type: "string", input: false, returned: false, required: false },
        status: { type: "string", input: false, returned: false, required: false },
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
