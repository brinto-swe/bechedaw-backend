import { z } from "zod";
import type { readEnv } from "../../config/env.js";
import type { CheckoutCustomer } from "./checkout-customer.js";

type Env = Extract<ReturnType<typeof readEnv>, { SSLCOMMERZ_SANDBOX_ENABLED: true }>;
type GatewayConfig = Pick<Env, "SSLCOMMERZ_STORE_ID" | "SSLCOMMERZ_STORE_PASSWORD">;
type CheckoutConfig = GatewayConfig & Pick<Env, "SSLCOMMERZ_SANDBOX_ENABLED" | "SSLCOMMERZ_CALLBACK_BASE_URL" | "FRONTEND_ORIGIN">;

export const paymentPath = "/api/payments/sslcommerz";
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
  customer: CheckoutCustomer;
}) => Promise<GatewayResult>;

export function createSandboxGateway(env: CheckoutConfig, send: typeof fetch = fetch): CheckoutGateway {
  const configured = new URL(env.SSLCOMMERZ_CALLBACK_BASE_URL);
  const frontend = new URL(env.FRONTEND_ORIGIN);
  // Netlify forwards /api to the deployed backend. A local ngrok tunnel can disappear mid-payment.
  const useProxy = frontend.protocol === "https:" && frontend.hostname.endsWith(".netlify.app") &&
    (configured.hostname.endsWith(".ngrok-free.dev") || configured.hostname.endsWith(".ngrok-free.app"));
  const base = useProxy ? frontend : configured;
  const callback = (event: string) => new URL(`${paymentPath}/${event}`, base).href;

  return async ({ transactionId, price, listingTitle, customer }) => {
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
      cus_name: customer.name,
      cus_email: customer.email,
      cus_add1: customer.address,
      cus_add2: customer.address2 ?? "",
      cus_city: customer.city,
      cus_state: customer.state ?? "",
      cus_postcode: customer.postcode,
      cus_country: customer.country,
      cus_phone: customer.phone,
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
