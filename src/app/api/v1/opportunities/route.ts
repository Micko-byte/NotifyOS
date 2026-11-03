import { z } from "zod";
import { createOpportunity, listBoard } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "sales.read" }, () => listBoard(db));

export const POST = secured({ permission: "sales.write", body: z.object(S.opportunityFields), status: 201 }, ({ user, body }) => createOpportunity(db, user, body));
