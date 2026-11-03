import { z } from "zod";
import { trialBalanceReport } from "@services/reports";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ to: S.date });

export const GET = secured({ permission: "finance.read", query }, ({ query }) => trialBalanceReport(db, query));
