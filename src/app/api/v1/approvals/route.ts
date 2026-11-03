import { z } from "zod";
import { listApprovals } from "@services/approvals";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional() });

export const GET = secured({ permission: "approvals.decide", query }, ({ query }) => listApprovals(db, query.status));
