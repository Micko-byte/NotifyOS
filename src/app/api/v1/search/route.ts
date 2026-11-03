import { z } from "zod";
import { globalSearch } from "@services/search";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ q: z.string().trim().min(2).max(100) });

export const GET = secured({ permission: "authenticated", query, rateLimit: { limit: 120, windowSeconds: 60 } }, ({ user, query }) => globalSearch(db, user, query.q));
