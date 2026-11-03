import { z } from "zod";
import { searchDocuments } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ q: z.string().trim().min(2).max(200) });

export const GET = secured({ permission: "documents.read", query, rateLimit: { limit: 120, windowSeconds: 60 } }, ({ user, query }) => searchDocuments(db, user, { query: query.q }));
