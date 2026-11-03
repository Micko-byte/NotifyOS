import { z } from "zod";
import { listPayments, recordPayment } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  invoiceId: S.id,
  amount: S.money,
  date: S.date,
  bankAccountId: S.id,
  providerRef: S.optionalText(120),
  notes: S.optionalText(500),
});

export const GET = secured({ permission: "finance.read" }, () => listPayments(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => recordPayment(db, user, body));
