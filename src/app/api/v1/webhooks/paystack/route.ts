import { handlePaystackWebhook } from "@services/payment-gateways";
import { publicRoute, webhookBody } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// Public by necessity. The signature is the authentication, and it is checked over the raw bytes before anything is read.
export const POST = publicRoute({ bucket: "webhook-paystack", rateLimit: { limit: 600, windowSeconds: 60 } }, async ({ req }) => (
  handlePaystackWebhook(db, await webhookBody(req), req.headers.get("x-paystack-signature"))
));
