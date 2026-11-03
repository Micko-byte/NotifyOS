import { z } from "zod";
import { getCampaign, updateCampaign } from "@services/marketing";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "marketing.read" }, ({ params }) => getCampaign(db, S.id.parse(params.id)));

export const PATCH = secured({ permission: "marketing.write", body: z.object(S.campaignFields).partial() }, ({ user, body, params }) => updateCampaign(db, user, S.id.parse(params.id), body));
