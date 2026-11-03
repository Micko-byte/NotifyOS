import { salesForecast } from "@services/sales";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "sales.read" }, () => salesForecast(db));
