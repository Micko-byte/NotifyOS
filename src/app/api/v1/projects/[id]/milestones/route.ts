import { z } from "zod";
import { createMilestone } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ name: S.requiredText(200), dueDate: S.optionalDate });

export const POST = secured({ permission: "projects.write", body, status: 201 }, ({ user, body, params }) => createMilestone(db, user, S.id.parse(params.id), body));
