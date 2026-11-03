import { z } from "zod";
import { updateContent } from "@services/marketing";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "marketing.write", body: z.object(S.contentFields).partial() }, ({ user, body, params }) => updateContent(db, user, S.id.parse(params.id), body));
