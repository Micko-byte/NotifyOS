import { z } from "zod";
import { getCompanyDetails, updateCompanyDetails } from "@services/settings";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const text = (max: number) => z.string().trim().max(max).nullable().optional();

const body = z.object({
  legalName: text(200),
  tradingName: text(200),
  // Kenya Revenue Authority PIN: a letter, nine digits, a letter.
  kraPin: z.string().trim().toUpperCase().regex(/^([A-Z]\d{9}[A-Z])?$/, "A KRA PIN is a letter, nine digits and a letter, such as P051234567X").nullable().optional(),
  registrationNumber: text(50),
  email: z.union([z.literal(""), z.string().trim().email()]).nullable().optional(),
  phone: text(30),
  address: text(500),
  website: z.union([z.literal(""), z.string().trim().url()]).nullable().optional(),
}).strict();

export const GET = secured({ permission: "settings.manage" }, async () => getCompanyDetails(db));

export const PUT = secured({ permission: "settings.manage", body }, async ({ user, body }) => updateCompanyDetails(db, user, body));
