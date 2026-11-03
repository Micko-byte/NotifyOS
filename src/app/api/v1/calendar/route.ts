import { z } from "zod";
import { calendarItems } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ from: S.date, to: S.date });

export const GET = secured({ permission: "tasks.read", query }, ({ user, query }) => calendarItems(db, user, query));
