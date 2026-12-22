import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { hasPermission, type Permission } from "@aimh/shared";
import { getSession, type AuthSession } from "./auth/session";
import { env } from "./env";
import { rateLimit } from "./rate-limit";
import { metaFromHeaders, type RequestMeta } from "./request";

export { ApiError, errors } from "./errors";
import { ApiError, errors } from "./errors";

export function json<T>(data: T, init?: number | ResponseInit) {
  return NextResponse.json(data, typeof init === "number" ? { status: init } : init);
}

/** JSON bodies above this size are rejected before parsing or validation. */
const MAX_BODY_BYTES = 256_000;

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF defence for cookie-authenticated requests: mutating requests must come
 * from our own origin (SameSite=Lax cookies are the first layer).
 */
function assertSameOrigin(req: NextRequest) {
  if (!MUTATING.has(req.method)) return;
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients (curl, n8n) don't send Origin and carry no ambient cookies
  const allowed = new Set([new URL(env.appUrl).origin, req.nextUrl.origin]);
  if (!allowed.has(origin)) throw errors.forbidden("Cross-origin request rejected");
}

interface HandlerOptions<S extends ZodTypeAny | undefined> {
  /** Set to false for public endpoints (login, register, health). */
  auth?: boolean;
  permission?: Permission;
  body?: S;
  /** Requests per minute for this route; defaults to the global API limit. */
  rateLimit?: { key: string; limit: number };
}

interface HandlerContext<S extends ZodTypeAny | undefined, A extends boolean> {
  req: NextRequest;
  params: Record<string, string>;
  meta: RequestMeta;
  session: A extends false ? AuthSession | null : AuthSession;
  body: S extends ZodTypeAny ? z.infer<S> : undefined;
}

type RouteContext = { params: Promise<Record<string, string>> };

export function apiHandler<S extends ZodTypeAny | undefined = undefined, A extends boolean = true>(
  options: HandlerOptions<S> & { auth?: A },
  handler: (ctx: HandlerContext<S, A>) => Promise<Response>,
) {
  return async (req: NextRequest, routeCtx: RouteContext): Promise<Response> => {
    const started = Date.now();
    try {
      assertSameOrigin(req);
      const meta = metaFromHeaders(req.headers);

      const session = await getSession();
      if (options.auth !== false && !session) throw errors.unauthorized();

      const rl = options.rateLimit
        ? rateLimit(`${options.rateLimit.key}:${meta.ip}`, options.rateLimit.limit)
        : rateLimit(`api:${session?.user.id ?? meta.ip}`, env.rateLimitApiPerMinute);
      if (!rl.ok) {
        const res = json({ error: { code: "rate_limited", message: "Too many requests, please slow down" } }, 429);
        res.headers.set("Retry-After", String(Math.ceil((rl.resetAt - Date.now()) / 1000)));
        return res;
      }

      if (options.permission && session && !hasPermission(session.user.role, options.permission)) {
        throw errors.forbidden();
      }

      let body: unknown = undefined;
      if (options.body) {
        const declared = Number(req.headers.get("content-length") ?? 0);
        if (declared > MAX_BODY_BYTES) throw errors.badRequest("Request body too large");
        const raw = await req.text();
        if (raw.length > MAX_BODY_BYTES) throw errors.badRequest("Request body too large");
        let parsed: unknown;
        try {
          parsed = raw ? JSON.parse(raw) : {};
        } catch {
          throw errors.badRequest("Body must be valid JSON");
        }
        body = options.body.parse(parsed);
      }

      const params = routeCtx?.params ? await routeCtx.params : {};
      return await handler({ req, params, meta, session, body } as HandlerContext<S, A>);
    } catch (err) {
      return toErrorResponse(err, req, started);
    }
  };
}

export function toErrorResponse(err: unknown, req?: NextRequest, started?: number): Response {
  if (err instanceof ApiError) {
    return json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  }
  if (err instanceof ZodError) {
    const fieldErrors = err.flatten().fieldErrors;
    const first = err.errors[0]?.message ?? "Invalid input";
    return json({ error: { code: "validation_error", message: first, details: fieldErrors } }, 422);
  }
  const ms = started ? Date.now() - started : 0;
  console.error(`[api] ${req?.method ?? ""} ${req?.nextUrl.pathname ?? ""} failed after ${ms}ms`, err);
  return json({ error: { code: "internal_error", message: "Something went wrong. Please try again." } }, 500);
}
