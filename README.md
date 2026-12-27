# Bechedaw backend

Bechedaw is a project demo for buying and selling secondhand goods across Bangladesh. Visitors can browse approved listings, filter by category, condition, location and price, and contact the marketplace team.

[Live demo](https://bechedaw.netlify.app/) · [Frontend repository](https://github.com/brinto-swe/bechedaw-frontend) · [Backend repository](https://github.com/brinto-swe/bechedaw-backend)

## Features by role

- **Buyer** — Save listings, place orders, confirm delivery and review verified purchases after delivery. Buyers who chose Sell at registration can apply to become Sellers with a business description and supporting document.
- **Seller** — Create, edit and remove listings, mark paid orders shipped, and view earnings and reviews. Material edits send listings back for approval.
- **Admin** — Manage users and categories, decide Seller applications, moderate and feature listings, moderate reviews, and inspect orders, payments, analytics and contact messages.

Buyers and Sellers can edit their profiles and photos. Signed-in users can ask the Gemini shopping assistant for listing suggestions when the service is configured.

## Demo Accounts

The evaluator receives the credentials privately. Sign in at [Bechedaw login](https://bechedaw.netlify.app/login) with the account for the role you want to test.

| Role | Dashboard | Example task |
| --- | --- | --- |
| Buyer | `/dashboard/buyer` | Save a listing or check an order |
| Seller | `/dashboard/seller` | Review My listings or check paid orders |
| Admin | `/dashboard/admin` | Review a pending listing or Seller application |

## Local setup

Use Node.js 22 or later, npm and a MongoDB replica set or Atlas cluster. Seller approvals, listing changes and payment settlement use transactions. Copy `.env.example` to `.env` in the backend directory and fill in the placeholders.

```dotenv
PORT=<local Express port>
FRONTEND_ORIGIN=<frontend origin>
BETTER_AUTH_URL=<public auth origin>
STRICT_JWT_REQUIRED=<true or false>
BETTER_AUTH_SECRET=<random secret of at least 32 characters>
GOOGLE_CLIENT_ID=<Google OAuth client ID>
GOOGLE_CLIENT_SECRET=<Google OAuth client secret>
MONGODB_URI=<MongoDB connection URI>
MONGODB_DB_NAME=<database name>
CLOUDINARY_CLOUD_NAME=<Cloudinary cloud name>
CLOUDINARY_API_KEY=<Cloudinary API key>
CLOUDINARY_API_SECRET=<Cloudinary API secret>
GEMINI_API_KEY=<optional Gemini API key>
SSLCOMMERZ_SANDBOX_ENABLED=<true or false>
SSLCOMMERZ_STORE_ID=<sandbox store ID>
SSLCOMMERZ_STORE_PASSWORD=<sandbox store password>
SSLCOMMERZ_CALLBACK_BASE_URL=<public HTTPS callback origin>
```

The default API port is 5000. With the local Next.js proxy, use the frontend origin on localhost port 3000 for both origin settings. Register `/api/auth/callback/google` on `BETTER_AUTH_URL` as the Google OAuth redirect URI. Cloudinary is required for photo uploads. Gemini is optional.

```sh
npm ci
npm run dev
```

Check `GET /api/health` on the local API. To typecheck and build, run:

```sh
npm run typecheck
npm run build
```

`npm start` runs the compiled server with environment variables supplied by the host. The dev script loads `.env` automatically.

## Vercel and authentication

Vercel builds with `npm run build` and uses the Express handler exported by `src/app.ts`. The handler shares initialization across requests on a warm instance. Netlify proxies `/api/*` to [Vercel](https://bechedaw-sooty.vercel.app/). Set `FRONTEND_ORIGIN` and `BETTER_AUTH_URL` to the [Netlify origin](https://bechedaw.netlify.app/) for that setup.

Better Auth supports email and Google login. Protected requests require a session cookie and a matching five-minute JWT by default. Express verifies the JWT against Better Auth’s JWKS and checks the current role and account status in MongoDB. Setting `STRICT_JWT_REQUIRED` to false temporarily allows cookie-only clients. Supplied tokens always require verification.

## Sandbox payments

SSLCommerz checkout is disabled by default. To test it, enable `SSLCOMMERZ_SANDBOX_ENABLED` and supply the sandbox store settings and a reachable HTTPS callback origin. The Netlify origin can forward the success, failure, cancellation and IPN callbacks under `/api/payments/sslcommerz`. The API verifies payment before marking an order paid and the listing sold. This integration supports test payments only.

## Key packages

`express`, `mongodb`, `better-auth`, `jose`, `zod`, `multer`, `cloudinary`, `@google/genai`, `typescript` and `tsx`.

## Production checks

The Netlify proxy returned HTTP 200 for `/api/health` and `/api/auth/jwks`, and HTTP 401 for `/api/auth/token` without a session. Local tests covered role checks and dashboard redirects.

**Still unverified in production** — Email and Google login through each role’s dashboard, Seller and listing approvals, uploads, Gemini recommendations, sandbox checkout and payment return, shipping and delivery, reviews, and Contact submission.
