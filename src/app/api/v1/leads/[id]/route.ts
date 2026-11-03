import { z } from "zod";
import { updateLead } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object(S.leadFields).partial().extend({ status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "DISQUALIFIED"]).optional() });

export const PATCH = secured({ permission: "crm.write", body }, ({ user, body, params }) => updateLead(db, user, S.id.parse(params.id), body));
