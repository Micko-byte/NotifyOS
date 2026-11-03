import { z } from "zod";
import { matchStatementLine } from "@services/bank";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ statementLineId: S.id, journalLineId: S.id });

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => matchStatementLine(db, user, body));
