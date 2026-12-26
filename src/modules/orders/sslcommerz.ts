import { z } from "zod";
import type { readEnv } from "../../config/env.js";

type GatewayConfig = Pick<ReturnType<typeof readEnv>,
  "SSLCOMMERZ_STORE_ID" | "SSLCOMMERZ_STORE_PASSWORD" | "BETTER_AUTH_URL">;

const customer = z.object({
  name: z.string().trim().min(1).max(50),
  email: z.email().max(50),
  address: z.string().trim().min(1).max(50),
  city: z.string().trim().min(1).max(50),
  phone: z.string().trim().min(1).max(20),
});

const sandbox = "https://sandbox.sslcommerz.com";
const responseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("FAILED") }),
  z.object({
    status: z.literal("SUCCESS"),
    sessionkey: z.string().trim().min(1).max(50),
    GatewayPageURL: z.url().refine((value) => {
      const url = new URL(value);
      return url.origin === sandbox && !url.username && !url.password;
    }),
  }),
]);

export type GatewayResult =
  | { state: "ready"; checkoutUrl: string; sessionKey: string }
  | { state: "rejected" | "reconciliation" };

export type CheckoutGateway = (input: {
  transactionId: string;
  price: number;
  listingTitle: string;
  buyer: unknown;
}) => Promise<GatewayResult>;

export function createSandboxGateway(env: GatewayConfig, send: typeof fetch = fetch): CheckoutGateway {
  const callback = (event: string) => new URL(`/api/payments/sslcommerz/${event}`, env.BETTER_AUTH_URL).href;

  return async ({ transactionId, price, listingTitle, buyer }) => {
    const contact = customer.safeParse(buyer);
    if (!contact.success) return { state: "rejected" };
    const body = new URLSearchParams({
      store_id: env.SSLCOMMERZ_STORE_ID,
      store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
      total_amount: price.toFixed(2),
      currency: "BDT",
      tran_id: transactionId,
      success_url: callback("success"),
      fail_url: callback("fail"),
      cancel_url: callback("cancel"),
      ipn_url: callback("ipn"),
      shipping_method: "NO",
      product_name: listingTitle,
      product_category: "Secondhand goods",
      product_profile: "general",
      cus_name: contact.data.name,
      cus_email: contact.data.email,
      cus_add1: contact.data.address,
      cus_city: contact.data.city,
      cus_country: "Bangladesh",
      cus_phone: contact.data.phone,
    });
    const response = await send(`${sandbox}/gwprocess/v4/api.php`, {
      method: "POST",
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return { state: "reconciliation" };
    const result = responseSchema.safeParse(await response.json());
    if (!result.success) return { state: "reconciliation" };
    if (result.data.status === "FAILED") return { state: "rejected" };
    return { state: "ready", checkoutUrl: result.data.GatewayPageURL, sessionKey: result.data.sessionkey };
  };
}

export function createVerificationGateway(env: GatewayConfig, send: typeof fetch = fetch) {
  async function read(endpoint: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(`/validator/api/${endpoint}.php`, sandbox);
    url.search = new URLSearchParams({
      ...params,
      store_id: env.SSLCOMMERZ_STORE_ID,
      store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
      format: "json",
      v: "1",
    }).toString();
    const response = await send(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Gateway verification failed");
    return response.json();
  }

  return {
    validate: (valId: string) => read("validationserverAPI", { val_id: valId }),
    query: (transactionId: string) => read("merchantTransIDvalidationAPI", { tran_id: transactionId }),
  };
}

export type VerificationGateway = ReturnType<typeof createVerificationGateway>;
