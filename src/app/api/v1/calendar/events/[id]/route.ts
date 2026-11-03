import { deleteCalendarEvent } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const DELETE = secured({ permission: "tasks.write", status: 204 }, async ({ user, params }) => {
  await deleteCalendarEvent(db, user, S.id.parse(params.id));
});
