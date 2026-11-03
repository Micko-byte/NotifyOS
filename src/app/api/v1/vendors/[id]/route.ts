import { z } from "zod";
import { archiveVendor, updateVendor } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: S.requiredText(200),
  email: S.optionalEmail,
  phone: S.optionalText(40),
  taxPin: S.optionalText(40),
  notes: S.optionalText(2000),
}).partial();

export const PATCH = secured({ permission: "finance.write", body }, ({ user, body, params }) => updateVendor(db, user, S.id.parse(params.id), body));

export const DELETE = secured({ permission: "finance.write", status: 204 }, async ({ user, params }) => {
  await archiveVendor(db, user, S.id.parse(params.id));
});
