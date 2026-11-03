import { z } from "zod";
import { listAuditLogs } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({
  take: z.coerce.number().int().min(1).max(200).default(50),
  skip: z.coerce.number().int().min(0).default(0),
  entity: z.string().max(64).optional(),
  action: z.string().max(64).optional(),
});

export const GET = secured({ permission: "audit.read", query }, ({ query }) => listAuditLogs(db, query));
