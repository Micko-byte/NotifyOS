import { reverseManualJournal } from "@services/ledger";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "finance.write", body: S.reasonBody, status: 201 }, ({ user, body, params }) =>
  reverseManualJournal(db, user, S.id.parse(params.id), { reason: body.reason, date: body.date ?? new Date() }));
