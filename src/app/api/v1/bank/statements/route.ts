import { z } from "zod";
import { importStatement } from "@services/bank";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// About 10,000 statement rows. Larger uploads are refused rather than parsed.
const body = z.object({ accountId: S.id, csv: z.string().min(1).max(1_000_000) });

export const POST = secured({ permission: "finance.write", body, status: 201, rateLimit: { limit: 30, windowSeconds: 600 } }, ({ user, body }) => importStatement(db, user, body));
