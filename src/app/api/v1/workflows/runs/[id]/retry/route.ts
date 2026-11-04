import * as S from "@services/schemas";
import { retryWorkflowRun } from "@services/workflows";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "workflows.manage", status: 204 }, async ({ user, params }) => {
  await retryWorkflowRun(db, user, S.id.parse(params.id));
});
