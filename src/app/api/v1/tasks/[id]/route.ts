import { z } from "zod";
import { deleteTask, updateTask } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "tasks.write", body: z.object(S.taskFields).partial() }, ({ user, body, params }) => updateTask(db, user, S.id.parse(params.id), body));

export const DELETE = secured({ permission: "tasks.write", status: 204 }, async ({ user, params }) => {
  await deleteTask(db, user, S.id.parse(params.id));
});
