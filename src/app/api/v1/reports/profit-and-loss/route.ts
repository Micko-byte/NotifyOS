import { z } from "zod";
import { profitAndLoss } from "@services/reports";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ from: S.date, to: S.date });

export const GET = secured({ permission: "finance.read", query }, ({ query }) => profitAndLoss(db, query));
