import { z } from "zod";
import { createProject, listProjects } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "projects.read" }, () => listProjects(db));

export const POST = secured({ permission: "projects.write", body: z.object(S.projectFields), status: 201 }, ({ user, body }) => createProject(db, user, body));
