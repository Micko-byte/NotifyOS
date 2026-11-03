import { secured } from "@/lib/server/api";

export const GET = secured({ permission: "authenticated" }, async ({ user }) => user);
