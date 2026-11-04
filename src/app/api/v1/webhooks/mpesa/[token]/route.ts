import { NextResponse } from "next/server";
import { handleMpesaWebhook } from "@services/payment-gateways";
import { publicRoute, webhookBody } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// Public by necessity. Daraja signs nothing, so the service checks this secret address and then asks Daraja to confirm.
export const POST = publicRoute({ bucket: "webhook-mpesa", rateLimit: { limit: 600, windowSeconds: 60 } }, async ({ req, params }) => {
  await handleMpesaWebhook(db, params.token, await webhookBody(req));
  return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" });
});
