import { publicRoute } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const dynamic = "force-dynamic";

export const GET = publicRoute({ bucket: "health", rateLimit: "none" }, async () => {
  await db.$queryRaw`SELECT 1`;
  return { status: "ok" };
});
