import { z } from "zod";
import { paymentTermsDays, setPaymentTermsDays } from "@services/finance";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ paymentTermsDays: z.coerce.number().int().min(0).max(365) });

export const GET = secured({ permission: "finance.read" }, async () => ({ paymentTermsDays: await paymentTermsDays(db) }));

export const PUT = secured({ permission: "finance.approve", body, status: 204 }, async ({ user, body }) => {
  await setPaymentTermsDays(db, user, body.paymentTermsDays);
});
