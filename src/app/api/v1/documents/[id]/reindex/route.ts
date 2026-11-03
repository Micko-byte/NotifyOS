import { reindexDocument } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "documents.read", rateLimit: { limit: 20, windowSeconds: 600 } }, ({ user, params }) => reindexDocument(db, user, S.id.parse(params.id)));
