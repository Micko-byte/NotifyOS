import { listTimeEntries } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "projects.read" }, ({ params }) => listTimeEntries(db, { projectId: S.id.parse(params.id) }));
