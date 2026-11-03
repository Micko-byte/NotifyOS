import { z } from "zod";
import { getOpportunity, updateOpportunity } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "sales.read" }, ({ params }) => getOpportunity(db, S.id.parse(params.id)));

export const PATCH = secured({ permission: "sales.write", body: z.object(S.opportunityFields).partial() }, ({ user, body, params }) => updateOpportunity(db, user, S.id.parse(params.id), body));
