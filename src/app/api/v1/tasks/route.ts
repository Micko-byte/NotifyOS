import { z } from "zod";
import { createTask, listTasks } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ projectId: S.id.optional(), assigneeId: S.id.optional(), openOnly: z.enum(["true", "false"]).optional() });

export const GET = secured({ permission: "tasks.read", query }, ({ user, query }) => listTasks(db, user, { ...query, openOnly: query.openOnly === "true" }));

export const POST = secured({ permission: "tasks.write", body: z.object(S.taskFields), status: 201 }, ({ user, body }) => createTask(db, user, body));
