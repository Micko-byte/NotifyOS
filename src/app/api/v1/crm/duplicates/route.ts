import { z } from "zod";
import { findDuplicates, listDuplicateGroups } from "@services/crm";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({
  company: z.string().trim().max(200).optional(),
  domain: z.string().trim().max(200).optional(),
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
});

// With search fields, checks a record before it is created. Without them, reports duplicates that already exist.
export const GET = secured({ permission: "crm.read", query }, ({ query }) =>
  Object.values(query).some(Boolean) ? findDuplicates(db, query) : listDuplicateGroups(db));
