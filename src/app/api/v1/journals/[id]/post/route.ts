import { postDraftJournal } from "@services/ledger";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "finance.write" }, ({ user, params }) => postDraftJournal(db, user, S.id.parse(params.id)));
