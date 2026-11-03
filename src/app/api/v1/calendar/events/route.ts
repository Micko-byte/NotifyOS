import { z } from "zod";
import { createCalendarEvent } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  title: S.requiredText(200),
  startsAt: S.date,
  endsAt: S.date,
  location: S.optionalText(200),
  notes: S.optionalText(2000),
  shared: z.boolean().optional(),
});

export const POST = secured({ permission: "tasks.write", body, status: 201 }, ({ user, body }) => createCalendarEvent(db, user, body));
