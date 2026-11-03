import { z } from "zod";
import { moveOpportunity } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ stage: S.oppStage, expectedStage: S.oppStage.optional(), lostReason: S.optionalText(500) });

// Moving to WON also activates the client and creates a project and an invoice waiting for approval.
export const POST = secured({ permission: "sales.write", body }, ({ user, body, params }) => moveOpportunity(db, user, S.id.parse(params.id), body));
