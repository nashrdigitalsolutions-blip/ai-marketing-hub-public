/**
 * Static security audit of every API route. Fails when a new route is added
 * without an explicit access decision, so nothing ships open by accident.
 *
 * - Routes built with apiHandler must name a permission, unless they are
 *   listed below as "any signed-in user" or "public".
 * - Public routes must prove the caller some other way (shared secret,
 *   signature, OAuth state) or be one of the auth endpoints.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@aimh/shared";

const API_ROOT = path.resolve(__dirname, "../apps/web/src/app/api/v1");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** Routes any signed-in member may call: they only touch the caller's own data. */
const SESSION_ONLY = new Set([
  "GET auth/me",
  "POST auth/password",
  "POST context",
  "GET notifications",
  "POST notifications/read",
  "GET sessions",
  "DELETE sessions",
  "DELETE sessions/[id]",
]);

/** Public routes and the check each one must contain instead of a session. */
const PUBLIC: Record<string, RegExp> = {
  "POST auth/login": /rateLimit/,
  "POST auth/register": /rateLimit/,
  "POST auth/logout": /destroyCurrentSession\(\)/,
  "GET health": /if \(!session\)/,
  "GET cron/publish": /safeEqual\(token, secret\)/,
  "POST cron/publish": /safeEqual\(token, secret\)/,
  "POST automation/workflows/[key]/run": /authorizeAutomation\(req\)/,
  "POST automation/logs": /authorizeAutomation\(req\)/,
  "GET automation/reports/latest": /authorizeAutomation\(req\)/,
  "GET automation/approvals/pending": /authorizeAutomation\(req\)/,
  "GET meta/webhooks": /safeEqual\(/,
  "POST meta/webhooks": /verifyHmacSha256Signature\(/,
  "GET meta/oauth/callback": /getSession\(\)[\s\S]*readOAuthFlow\(/,
};

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return routeFiles(full);
    return e.name === "route.ts" ? [full] : [];
  });
}

interface Handler {
  id: string;
  source: string;
  options: string | null;
}

function handlers(): Handler[] {
  return routeFiles(API_ROOT).flatMap((file) => {
    const source = fs.readFileSync(file, "utf8");
    const rel = path.relative(API_ROOT, path.dirname(file)).split(path.sep).join("/");
    return METHODS.flatMap((method) => {
      const direct = new RegExp(`export\\s+const\\s+${method}\\s*=\\s*apiHandler\\(\\s*(\\{[^]*?\\})\\s*,`).exec(source);
      const declared = new RegExp(`export\\s+(?:const\\s+${method}\\b|async\\s+function\\s+${method}\\b|\\{[^}]*\\b${method}\\b[^}]*\\})`).test(source);
      if (!direct && !declared) return [];
      // `export const GET = run` style: find the options of the handler it aliases.
      const alias = new RegExp(`export\\s+const\\s+${method}\\s*=\\s*(\\w+)\\s*;`).exec(source);
      const aliased = alias ? new RegExp(`const\\s+${alias[1]}\\s*=\\s*apiHandler\\(\\s*(\\{[^]*?\\})\\s*,`).exec(source) : null;
      const options = direct?.[1] ?? aliased?.[1] ?? null;
      return [{ id: `${method} ${rel}`, source, options }];
    });
  });
}

const all = handlers();

describe("API route access control", () => {
  it("finds the API routes", () => {
    expect(all.length).toBeGreaterThan(80);
  });

  it("gives every handler an explicit access decision", () => {
    const undecided = all
      .filter((h) => !PUBLIC[h.id] && !SESSION_ONLY.has(h.id))
      .filter((h) => !h.options || !/permission:\s*"[^"]+"/.test(h.options))
      .map((h) => h.id);
    expect(undecided).toEqual([]);
  });

  it("only uses permissions that exist in the RBAC matrix", () => {
    const known = new Set<string>(PERMISSIONS);
    const unknown = all.flatMap((h) =>
      [...(h.options ?? "").matchAll(/permission:\s*"([^"]+)"/g)].map((m) => m[1]!).filter((p) => !known.has(p)).map((p) => `${h.id}: ${p}`),
    );
    expect(unknown).toEqual([]);
  });

  it("keeps public routes to the reviewed list, each with its own check", () => {
    const publicHandlers = all.filter((h) => !h.options || /auth:\s*false/.test(h.options));
    const unexpected = publicHandlers.filter((h) => !PUBLIC[h.id]).map((h) => h.id);
    expect(unexpected).toEqual([]);
    const missingCheck = publicHandlers.filter((h) => PUBLIC[h.id] && !PUBLIC[h.id]!.test(h.source)).map((h) => h.id);
    expect(missingCheck).toEqual([]);
  });

  it("keeps the allow-lists free of stale entries", () => {
    const ids = new Set(all.map((h) => h.id));
    expect([...SESSION_ONLY, ...Object.keys(PUBLIC)].filter((id) => !ids.has(id))).toEqual([]);
  });

  it("never reads secrets or tokens into client components", () => {
    const clientFiles = routeFilesUnder(path.resolve(__dirname, "../apps/web/src")).filter((f) =>
      /^\s*["']use client["']/.test(fs.readFileSync(f, "utf8")),
    );
    expect(clientFiles.length).toBeGreaterThan(10);
    const offenders = clientFiles.filter((f) => {
      const src = fs.readFileSync(f, "utf8");
      return /process\.env\.(?!NODE_ENV)/.test(src) || /localStorage|sessionStorage/.test(src) || /@aimh\/database|server\/crypto/.test(src);
    });
    expect(offenders.map((f) => path.relative(API_ROOT, f))).toEqual([]);
  });
});

function routeFilesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return routeFilesUnder(full);
    return /\.tsx?$/.test(e.name) ? [full] : [];
  });
}
