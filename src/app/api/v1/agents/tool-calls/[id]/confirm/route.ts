import { z } from "zod";
import { confirmToolCall } from "@services/agent-runner";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ confirmed: z.boolean() });

// Only the person whose run this is can answer. The service checks that, and re-checks their permission.
export const POST = secured({ permission: "agents.use", body }, ({ user, body, params }) => confirmToolCall(db, user, S.id.parse(params.id), body));
