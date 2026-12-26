import { z } from "zod";

const text = z.string().trim().max(50, "Use at most 50 characters.")
  .regex(/^[^\p{Cc}]*$/u, "Use a single line.");
const required = text.min(1, "This field is required.");

export const checkoutCustomer = z.strictObject({
  name: required.regex(/\p{L}/u, "Enter your full name."),
  email: z.string().trim().max(50, "Use at most 50 characters.").pipe(z.email("Enter a valid email address.")),
  phone: z.string().trim().max(20, "Use at most 20 characters.")
    .regex(/^\+?\d{7,15}$/, "Enter 7–15 digits with an optional leading +."),
  address: required,
  address2: text.optional(),
  city: required,
  state: text.optional(),
  postcode: z.string().trim().max(30).regex(/^\d{4}$/, "Enter a four-digit Bangladeshi postcode."),
  country: z.literal("Bangladesh"),
});

export type CheckoutCustomer = z.infer<typeof checkoutCustomer>;
