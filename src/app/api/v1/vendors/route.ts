import { z } from "zod";
import { createVendor, listVendors } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: S.requiredText(200),
  email: S.optionalEmail,
  phone: S.optionalText(40),
  taxPin: S.optionalText(40),
  notes: S.optionalText(2000),
});

export const GET = secured({ permission: "finance.read" }, () => listVendors(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => createVendor(db, user, body));
