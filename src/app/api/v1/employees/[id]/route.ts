import { z } from "zod";
import { getEmployee, updateEmployee } from "@services/people";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "hr.read" }, ({ user, params }) => getEmployee(db, user, S.id.parse(params.id)));

export const PATCH = secured({ permission: "hr.write", body: z.object(S.employeeFields).partial(), status: 204 }, async ({ user, body, params }) => {
  await updateEmployee(db, user, S.id.parse(params.id), body);
});
