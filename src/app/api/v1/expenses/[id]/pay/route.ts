import { z } from "zod";
import { payExpense } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ date: S.date, paidFromAccountId: S.id });

export const POST = secured({ permission: "finance.write", body }, ({ user, body, params }) => payExpense(db, user, S.id.parse(params.id), body));
