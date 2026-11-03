import { deleteDraftJournal, getJournal, updateDraftJournal } from "@services/ledger";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "finance.read" }, ({ params }) => getJournal(db, S.id.parse(params.id)));

export const PUT = secured({ permission: "finance.write", body: S.journalBody }, ({ user, body, params }) => updateDraftJournal(db, user, S.id.parse(params.id), body));

export const DELETE = secured({ permission: "finance.write", status: 204 }, async ({ user, params }) => {
  await deleteDraftJournal(db, user, S.id.parse(params.id));
});
