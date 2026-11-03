import { z } from "zod";
import { reconciliation } from "@services/bank";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ accountId: S.id });

export const GET = secured({ permission: "finance.read", query }, ({ query }) => reconciliation(db, query.accountId));
