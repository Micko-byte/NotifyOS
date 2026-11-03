import { z } from "zod";
import { executiveDashboard } from "@services/dashboard";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ period: z.enum(["month", "quarter", "year", "last12"]).optional() });

// The service leaves out every section the caller's role cannot read.
export const GET = secured({ permission: "dashboard.read", query }, ({ user, query }) => executiveDashboard(db, user, query));
