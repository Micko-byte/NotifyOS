import { z } from "zod";
import { createEmployee, listEmployees } from "@services/people";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "hr.read" }, ({ user }) => listEmployees(db, user));

export const POST = secured({ permission: "hr.write", body: z.object(S.employeeFields), status: 201 }, ({ user, body }) => createEmployee(db, user, body));
