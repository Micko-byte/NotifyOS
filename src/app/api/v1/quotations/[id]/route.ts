import { z } from "zod";
import { deleteDraftQuotation, setQuotationStatus } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ status: z.enum(["DRAFT", "SENT", "ACCEPTED", "REJECTED"]) });

export const PATCH = secured({ permission: "sales.write", body }, ({ user, body, params }) => setQuotationStatus(db, user, S.id.parse(params.id), body.status));

export const DELETE = secured({ permission: "sales.write", status: 204 }, async ({ user, params }) => {
  await deleteDraftQuotation(db, user, S.id.parse(params.id));
});
