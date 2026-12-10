import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError, type ZodTypeAny } from "zod";
import { AccountingError } from "@services/accounting";
import { AppError, forbidden, unauthenticated } from "@services/errors";
import type { SessionUser } from "@services/identity";
import type { Permission } from "@services/permissions";
import { refreshConfig } from "@services/integration-config";
import { hitRateLimit } from "@services/rate-limit";
import { hasPermission } from "@services/rbac";
import { db } from "./db";
import { getCurrentUser } from "./session";

/**
 * Every route handler under /api/v1 must be built with secured() or publicRoute(). tests/unit/route-guard.test.ts
 * fails the build if one is not, and tests/e2e/api-guard.spec.ts checks secured routes refuse anonymous callers.
 */

type RouteContext = { params: Promise<Record<string, string>> };
type Limit = { limit: number; windowSeconds: number };

type Options<B extends ZodTypeAny | undefined, Q extends ZodTypeAny | undefined> = {
  body?: B;
  query?: Q;
  status?: number;
  rateLimit?: Limit;
};

type Parsed<S> = S extends ZodTypeAny ? z.infer<S> : undefined;

type BaseArgs<B, Q> = {
  req: NextRequest;
  body: Parsed<B>;
  query: Parsed<Q>;
  params: Record<string, string>;
  ip: string;
};

export function clientIp(req: NextRequest) {
  // Load balancers append the address they saw, so the last entry is the one a client cannot forge.
  return req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "unknown";
}

/** Rejects cross-site browser requests. JSON-only bodies also force a CORS preflight, which we never approve. */
function assertSameOrigin(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  if (origin) {
    const allowed = process.env.AUTH_URL ? new URL(process.env.AUTH_URL).origin : req.nextUrl.origin;
    if (origin !== allowed) throw forbidden("Cross-site request refused");
  } else if (req.headers.get("sec-fetch-site") === "cross-site") {
    throw forbidden("Cross-site request refused");
  }
}

async function parse<B extends ZodTypeAny | undefined, Q extends ZodTypeAny | undefined>(req: NextRequest, options: Options<B, Q>) {
  let body: unknown;
  if (options.body) {
    if (!req.headers.get("content-type")?.includes("application/json")) {
      throw new AppError("unsupported_media_type", 415, "Send a JSON body with Content-Type: application/json");
    }
    const raw = await req.json().catch(() => { throw new AppError("bad_request", 400, "Body is not valid JSON"); });
    body = options.body.parse(raw);
  }
  const query = options.query ? options.query.parse(Object.fromEntries(req.nextUrl.searchParams)) : undefined;
  return { body: body as Parsed<B>, query: query as Parsed<Q> };
}

/** For a handler that needs a second permission, such as an action spanning two modules. */
export function requirePermission(user: SessionUser, permission: Permission) {
  if (!hasPermission(user, permission)) throw forbidden();
}

function errorResponse(error: unknown) {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: { code: "validation_failed", message: "Some fields are invalid", details: z.flattenError(error) } }, { status: 422 });
  }
  if (error instanceof AccountingError) {
    return NextResponse.json({ error: { code: "accounting_rule", message: error.message } }, { status: 400 });
  }
  if (error instanceof AppError) {
    const headers: Record<string, string> = {};
    const retry = (error.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (retry) headers["Retry-After"] = String(retry);
    return NextResponse.json({ error: { code: error.code, message: error.message, details: error.details } }, { status: error.status, headers });
  }
  // Log only the type and message: a full Prisma error can include query parameters.
  console.error("Unhandled API error:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");
  return NextResponse.json({ error: { code: "internal_error", message: "Something went wrong" } }, { status: 500 });
}

function build<B extends ZodTypeAny | undefined, Q extends ZodTypeAny | undefined, A>(
  options: Options<B, Q>,
  prepare: (req: NextRequest, ip: string) => Promise<A>,
  handler: (args: BaseArgs<B, Q> & A) => Promise<unknown>,
) {
  return async (req: NextRequest, context: RouteContext) => {
    try {
      assertSameOrigin(req);
      // Keys saved in Admin → Integrations, such as for payment webhooks that arrive without a session.
      await refreshConfig(db);
      const ip = clientIp(req);
      const extra = await prepare(req, ip);
      const { body, query } = await parse(req, options);
      const data = await handler({ req, body, query, params: await context.params, ip, ...extra });
      // A handler can return its own response, such as a file download.
      if (data instanceof Response) return data;
      if (options.status === 204) return new NextResponse(null, { status: 204 });
      return NextResponse.json({ data: data ?? null }, { status: options.status ?? 200 });
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** Authenticated route. `permission` is required: use "authenticated" to state that any signed-in user may call it. */
export function secured<B extends ZodTypeAny | undefined = undefined, Q extends ZodTypeAny | undefined = undefined>(
  config: Options<B, Q> & { permission: Permission | "authenticated" },
  handler: (args: BaseArgs<B, Q> & { user: SessionUser }) => Promise<unknown>,
) {
  return build(config, async () => {
    const user = await getCurrentUser();
    if (!user) throw unauthenticated();
    if (config.permission !== "authenticated" && !hasPermission(user, config.permission)) throw forbidden();
    if (config.rateLimit) await limit(`api:${user.id}:${config.permission}`, config.rateLimit);
    return { user };
  }, handler);
}

/** The exact bytes of a provider's message, which is what its signature covers. Far larger than any real one is refused. */
export async function webhookBody(req: NextRequest) {
  const text = await req.text();
  if (text.length > 1_000_000) throw new AppError("too_large", 413, "Body is too large");
  return text;
}

/** Deliberately unauthenticated route. Rate limited by client IP. */
export function publicRoute<B extends ZodTypeAny | undefined = undefined, Q extends ZodTypeAny | undefined = undefined>(
  config: Omit<Options<B, Q>, "rateLimit"> & { rateLimit: Limit | "none"; bucket: string },
  handler: (args: BaseArgs<B, Q>) => Promise<unknown>,
) {
  return build({ ...config, rateLimit: undefined }, async (_req, ip) => {
    if (config.rateLimit !== "none") await limit(`public:${config.bucket}:${ip}`, config.rateLimit);
    return {};
  }, handler);
}

async function limit(key: string, { limit: max, windowSeconds }: Limit) {
  await hitRateLimit(db, key, max, windowSeconds);
}
