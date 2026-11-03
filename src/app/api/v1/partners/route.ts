import { z } from "zod";
import { createPartner, listPartners } from "@services/partnerships";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "partnerships.read" }, () => listPartners(db));

export const POST = secured({ permission: "partnerships.write", body: z.object(S.partnerFields), status: 201 }, ({ user, body }) => createPartner(db, user, body));
