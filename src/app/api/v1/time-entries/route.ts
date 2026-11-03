import { z } from "zod";
import { logTime } from "@services/projects";
import * as S from "@services/schemas";
import { requirePermission, secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ projectId: S.id, taskId: S.optionalId, date: S.date, hours: S.hours, description: S.optionalText(500) });

export const POST = secured({ permission: "tasks.write", body, status: 201 }, ({ user, body }) => {
  requirePermission(user, "projects.read");
  return logTime(db, user, body);
});
