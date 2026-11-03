import { z } from "zod";
import { listCostRates, setCostRate } from "@services/projects";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ userId: S.id, effectiveFrom: S.date, hourlyRate: S.money });

export const GET = secured({ permission: "finance.write" }, () => listCostRates(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => setCostRate(db, user, body));
