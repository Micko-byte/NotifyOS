import { projectProfitability } from "@services/projects";
import * as S from "@services/schemas";
import { requirePermission, secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// Includes labour cost, so it needs finance access as well as project access.
export const GET = secured({ permission: "projects.read" }, ({ user, params }) => {
  requirePermission(user, "finance.read");
  return projectProfitability(db, S.id.parse(params.id));
});
