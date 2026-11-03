import { z } from "zod";
import { createCampaign, listCampaigns } from "@services/marketing";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "marketing.read" }, () => listCampaigns(db));

export const POST = secured({ permission: "marketing.write", body: z.object(S.campaignFields), status: 201 }, ({ user, body }) => createCampaign(db, user, body));
