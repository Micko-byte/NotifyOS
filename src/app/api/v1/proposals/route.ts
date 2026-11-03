import { z } from "zod";
import { createProposal, listProposals } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ opportunityId: S.id, title: S.requiredText(200), content: S.requiredText(50000) });

export const GET = secured({ permission: "sales.read" }, () => listProposals(db));

export const POST = secured({ permission: "sales.write", body, status: 201 }, ({ user, body }) => createProposal(db, user, body));
