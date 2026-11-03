import { z } from "zod";
import { addAgreement } from "@services/partnerships";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  title: S.requiredText(200),
  startDate: S.optionalDate,
  endDate: S.optionalDate,
  commissionRate: z.preprocess((value) => (value === "" ? null : value), S.taxRate.nullable().optional()),
  terms: S.optionalText(5000),
});

export const POST = secured({ permission: "partnerships.write", body, status: 201 }, ({ user, body, params }) => addAgreement(db, user, S.id.parse(params.id), body));
