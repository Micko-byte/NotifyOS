import { z } from "zod";
import { addPartnerNote } from "@services/partnerships";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ body: S.requiredText(5000), nextFollowUpAt: S.optionalDate });

export const POST = secured({ permission: "partnerships.write", body, status: 201 }, ({ user, body, params }) => addPartnerNote(db, user, S.id.parse(params.id), body));
