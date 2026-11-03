import { z } from "zod";
import { getInvoice, updateDraftInvoice } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ dueAt: S.optionalDate, items: z.array(S.documentLine).min(1).max(100) });

export const GET = secured({ permission: "finance.read" }, ({ params }) => getInvoice(db, S.id.parse(params.id)));

export const PUT = secured({ permission: "finance.write", body }, ({ user, body, params }) => updateDraftInvoice(db, user, S.id.parse(params.id), body));
