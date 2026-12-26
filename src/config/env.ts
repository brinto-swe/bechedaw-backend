import { z } from "zod";

const httpOrigin = z.string().trim().refine((value) => {
  const url = URL.parse(value);
  return (url?.protocol === "http:" || url?.protocol === "https:") &&
    url.origin === value;
});

const envSchema = z.object({
  PORT: z.string().trim().regex(/^\d+$/).transform(Number)
    .pipe(z.number().int().min(1).max(65535)).default(5000),
  FRONTEND_ORIGIN: httpOrigin,
  BETTER_AUTH_URL: httpOrigin,
  BETTER_AUTH_SECRET: z.string().trim().min(32),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  SSLCOMMERZ_STORE_ID: z.string().trim().min(1).max(30),
  SSLCOMMERZ_STORE_PASSWORD: z.string().trim().min(1).max(30),
  SSLCOMMERZ_SANDBOX_ENABLED: z.enum(["true", "false"]).transform((value) => value === "true").default(false),
  SSLCOMMERZ_CALLBACK_BASE_URL: z.string().trim().refine((value) => {
    if (!value) return true;
    const url = URL.parse(value);
    return url?.protocol === "https:" && (value === url.origin || value === url.origin + "/");
  }).optional(),
  MONGODB_URI: z.string().trim().regex(/^mongodb(?:\+srv)?:\/\/[^/?#\s]+/),
  MONGODB_DB_NAME: z.string().trim().min(1)
    .regex(/^[^/\\. "$*<>:|?\x00]+$/)
    .refine((name) => Buffer.byteLength(name) < 64),
}).refine((env) => !env.SSLCOMMERZ_SANDBOX_ENABLED || !!env.SSLCOMMERZ_CALLBACK_BASE_URL, {
  path: ["SSLCOMMERZ_CALLBACK_BASE_URL"],
});

export function readEnv(source: NodeJS.ProcessEnv = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const names = new Set(result.error.issues.map((issue) => issue.path[0]));
    throw new Error(`Invalid environment variables: ${[...names].join(", ")}`);
  }
  return result.data;
}
