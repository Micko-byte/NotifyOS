import { listUsers } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "users.manage" }, () => listUsers(db));
