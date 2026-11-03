import { z } from "zod";
import { createDraftJournal, listJournals } from "@services/ledger";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ status: z.enum(["DRAFT", "POSTED"]).optional(), accountId: S.id.optional(), page: S.pageQuery.shape.page });

export const GET = secured({ permission: "finance.read", query }, ({ query }) => listJournals(db, query));

export const POST = secured({ permission: "finance.write", body: S.journalBody, status: 201 }, ({ user, body }) => createDraftJournal(db, user, body));
