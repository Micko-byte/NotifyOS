import { z } from "zod";
import { createContent, listContent } from "@services/marketing";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "marketing.read" }, () => listContent(db));

export const POST = secured({ permission: "marketing.write", body: z.object(S.contentFields), status: 201 }, ({ user, body }) => createContent(db, user, body));
