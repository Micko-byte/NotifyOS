import { z } from "zod";
import { balanceSheet } from "@services/reports";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ to: S.date });

export const GET = secured({ permission: "finance.read", query }, ({ query }) => balanceSheet(db, query));
