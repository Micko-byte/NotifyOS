import { checkPaymentRequest } from "@services/payment-gateways";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "finance.write", rateLimit: { limit: 30, windowSeconds: 60 } }, ({ params }) => checkPaymentRequest(db, params.id));
