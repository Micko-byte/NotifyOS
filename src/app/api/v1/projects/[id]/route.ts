import { z } from "zod";
import { getProject, updateProject } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const { organisationId: _organisationId, ...fields } = S.projectFields;

export const GET = secured({ permission: "projects.read" }, ({ params }) => getProject(db, S.id.parse(params.id)));

export const PATCH = secured({ permission: "projects.write", body: z.object(fields).partial() }, ({ user, body, params }) => updateProject(db, user, S.id.parse(params.id), body));
