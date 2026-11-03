import { z } from "zod";
import { deleteTarget } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const DELETE = secured({ permission: "sales.write", status: 204 }, async ({ user, params }) => {
  await deleteTarget(db, user, S.id.parse(params.id));
});
