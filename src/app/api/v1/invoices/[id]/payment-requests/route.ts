import { z } from "zod";
import { listPaymentRequests, requestMpesaPayment, requestPaystackPayment } from "@services/payment-gateways";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const common = { amount: S.money, bankAccountId: S.id };
const body = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("PAYSTACK"), email: z.email().max(200), ...common }),
  z.object({ provider: z.literal("MPESA"), phone: z.string().trim().min(9).max(20), ...common }),
]);

export const GET = secured({ permission: "finance.read" }, ({ params }) => listPaymentRequests(db, params.id));

export const POST = secured({ permission: "finance.write", body, status: 201, rateLimit: { limit: 20, windowSeconds: 60 } }, ({ user, body, params }) => (
  body.provider === "PAYSTACK"
    ? requestPaystackPayment(db, user, { invoiceId: params.id, amount: body.amount, bankAccountId: body.bankAccountId, email: body.email })
    : requestMpesaPayment(db, user, { invoiceId: params.id, amount: body.amount, bankAccountId: body.bankAccountId, phone: body.phone })
));
