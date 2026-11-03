import { z } from "zod";
import { updateProposal } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  title: S.requiredText(200).optional(),
  content: S.requiredText(50000).optional(),
  status: z.enum(["DRAFT", "SENT", "ACCEPTED", "REJECTED"]).optional(),
});

export const PATCH = secured({ permission: "sales.write", body }, ({ user, body, params }) => updateProposal(db, user, S.id.parse(params.id), body));
