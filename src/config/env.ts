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
  STRICT_JWT_REQUIRED: z.enum(["true", "false"]).transform((value) => value === "true").default(true),
  BETTER_AUTH_SECRET: z.string().trim().min(32),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  GEMINI_API_KEY: z.string().trim().optional(),
  SSLCOMMERZ_SANDBOX_ENABLED: z.enum(["true", "false"]).transform((value) => value === "true").default(false),
  MONGODB_URI: z.string().trim().regex(/^mongodb(?:\+srv)?:\/\/[^/?#\s]+/),
  MONGODB_DB_NAME: z.string().trim().min(1)
    .regex(/^[^/\\. "$*<>:|?\x00]+$/)
    .refine((name) => Buffer.byteLength(name) < 64),
});

const sandboxSchema = z.object({
  SSLCOMMERZ_STORE_ID: z.string().trim().min(1).max(30),
  SSLCOMMERZ_STORE_PASSWORD: z.string().trim().min(1).max(30),
  SSLCOMMERZ_CALLBACK_BASE_URL: z.string().trim().refine((value) => {
    const url = URL.parse(value);
    return url?.protocol === "https:" && (value === url.origin || value === url.origin + "/");
  }),
});

function parseEnv<T>(schema: z.ZodType<T>, source: NodeJS.ProcessEnv) {
  const result = schema.safeParse(source);
  if (!result.success) {
    const names = new Set(result.error.issues.map((issue) => issue.path[0]));
    throw new Error(`Invalid environment variables: ${[...names].join(", ")}`);
  }
  return result.data;
}

export function readEnv(source: NodeJS.ProcessEnv = process.env) {
  const env = parseEnv(envSchema, source);
  if (!env.SSLCOMMERZ_SANDBOX_ENABLED) return { ...env, SSLCOMMERZ_SANDBOX_ENABLED: false as const };
  return { ...env, ...parseEnv(sandboxSchema, source), SSLCOMMERZ_SANDBOX_ENABLED: true as const };
}
