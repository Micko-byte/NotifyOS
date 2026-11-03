import { z } from "zod";
import { ensurePeriod, listPeriods } from "@services/ledger";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "finance.read" }, () => listPeriods(db));

// Periods are calendar months. This opens the month containing the date.
export const POST = secured({ permission: "finance.approve", body: z.object({ date: S.date }), status: 201 }, ({ body }) => ensurePeriod(db, body.date));
