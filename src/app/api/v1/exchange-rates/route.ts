import { z } from "zod";
import { listExchangeRates, setExchangeRate } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ currency: S.currency, effectiveDate: S.date, rate: S.rate });

export const GET = secured({ permission: "finance.read" }, () => listExchangeRates(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => setExchangeRate(db, user, body));
