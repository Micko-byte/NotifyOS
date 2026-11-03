import { z } from "zod";
import { listLeave, requestLeave } from "@services/people";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ employeeId: S.id, type: S.requiredText(60), startDate: S.date, endDate: S.date, reason: S.optionalText(1000) });

export const GET = secured({ permission: "hr.read" }, ({ user }) => listLeave(db, user));

export const POST = secured({ permission: "hr.write", body, status: 201 }, ({ user, body }) => requestLeave(db, user, body));
