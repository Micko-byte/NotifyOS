import { z } from "zod";
import { setMilestoneCompleted } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "projects.write", body: z.object({ completed: z.boolean() }), status: 204 }, async ({ user, body, params }) => {
  await setMilestoneCompleted(db, user, S.id.parse(params.id), body.completed);
});
