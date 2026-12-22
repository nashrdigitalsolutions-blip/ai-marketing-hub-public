#!/usr/bin/env node
/**
 * Production readiness check: `npm run check:prod`.
 *
 * Reads the root .env (or the process environment, which wins) and reports
 * settings that are missing, placeholders or unsafe for a public deployment.
 * With a reachable database it also looks for leftover demo users.
 * Exits with code 1 when anything is marked FAIL.
 *
 * Never prints secret values.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PLACEHOLDER = /^(replace-with|changeme|change-me|example|todo|xxx)/i;

/** Minimal .env parser (KEY=value, # comments, optional quotes). */
export function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let value = m[2];
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    out[m[1]] = value;
  }
  return out;
}

function isBase64Key32(value) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  return Buffer.from(value, "base64").length === 32;
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ level: "ok" | "warn" | "fail", key: string, message: string }[]}
 */
export function checkEnv(env) {
  const results = [];
  const ok = (key, message) => results.push({ level: "ok", key, message });
  const warn = (key, message) => results.push({ level: "warn", key, message });
  const fail = (key, message) => results.push({ level: "fail", key, message });
  const get = (k) => (env[k] ?? "").trim();

  // Database
  const db = get("DATABASE_URL");
  if (!db) fail("DATABASE_URL", "is not set");
  else if (/postgres:postgres@/.test(db)) warn("DATABASE_URL", "uses the default postgres/postgres credentials");
  else ok("DATABASE_URL", "is set");

  // Token encryption
  const key = get("TOKEN_ENCRYPTION_KEY");
  if (!key || PLACEHOLDER.test(key)) fail("TOKEN_ENCRYPTION_KEY", "is missing or still the placeholder");
  else if (!isBase64Key32(key)) fail("TOKEN_ENCRYPTION_KEY", "must be 32 random bytes encoded as base64");
  else ok("TOKEN_ENCRYPTION_KEY", "is a valid 32-byte key");

  // Public URL
  const appUrl = get("APP_URL");
  let parsed = null;
  try {
    parsed = new URL(appUrl);
  } catch {
    /* handled below */
  }
  if (!parsed) fail("APP_URL", "is missing or not a valid URL");
  else if (parsed.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(parsed.hostname))
    fail("APP_URL", "must use https:// for a public deployment (session cookies are Secure)");
  else if (parsed.protocol !== "https:") warn("APP_URL", "is a localhost URL: fine on your own PC, not for a public deployment");
  else ok("APP_URL", `is ${parsed.origin}`);

  // Registration
  if (get("ALLOW_REGISTRATION").toLowerCase() === "false") ok("ALLOW_REGISTRATION", "is off");
  else warn("ALLOW_REGISTRATION", "is on: anyone who can reach the app can create a workspace. Set it to false once yours exists");

  if (get("SHOW_DEMO_LOGINS").toLowerCase() === "true") fail("SHOW_DEMO_LOGINS", "is true: the login page would show demo passwords");
  else ok("SHOW_DEMO_LOGINS", "is off");

  // Shared secrets (optional features: empty means the feature is off)
  const secret = (k, min, feature) => {
    const v = get(k);
    if (!v) return warn(k, `is empty, so ${feature} is off`);
    if (PLACEHOLDER.test(v)) return fail(k, "is still the placeholder from .env.example");
    if (v.length < min) return fail(k, `must be at least ${min} characters`);
    ok(k, "is set");
  };
  secret("CRON_SECRET", 16, "the /api/v1/cron/publish endpoint");
  secret("AUTOMATION_API_KEY", 24, "the n8n automation API");

  // Meta
  const live = get("META_MODE").toLowerCase() === "live";
  if (!live) warn("META_MODE", "is mock: nothing is sent to Instagram or Facebook and data is simulated");
  else {
    ok("META_MODE", "is live");
    for (const k of ["META_APP_ID", "META_APP_SECRET"]) if (!get(k)) fail(k, "is required in live mode");
    const verify = get("META_WEBHOOK_VERIFY_TOKEN");
    if (!verify || PLACEHOLDER.test(verify) || verify.length < 16) fail("META_WEBHOOK_VERIFY_TOKEN", "needs a random value of 16+ characters in live mode");
    const redirect = get("META_OAUTH_REDIRECT_URI");
    if (!redirect.startsWith("https://")) fail("META_OAUTH_REDIRECT_URI", "must be an https:// URL in live mode (Meta requires it)");
    else if (parsed && !redirect.startsWith(parsed.origin)) warn("META_OAUTH_REDIRECT_URI", "is on a different origin than APP_URL");
  }

  // AI
  const provider = get("AI_PROVIDER").toLowerCase() || "ollama";
  if (provider === "mock") warn("AI_PROVIDER", "is mock: AI output is simulated");
  else if (provider === "groq" && !get("GROQ_API_KEY")) warn("GROQ_API_KEY", "is not set: AI output falls back to the simulator");
  else ok("AI_PROVIDER", `is ${provider} (${get(provider === "groq" ? "GROQ_MODEL" : "OLLAMA_MODEL") || "default model"})`);

  return results;
}

async function checkDatabase(env) {
  if (!env.DATABASE_URL) return [];
  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
    try {
      const demo = await prisma.user.count({ where: { email: { endsWith: "@demo.local" }, status: "ACTIVE" } });
      return [
        demo > 0
          ? { level: "fail", key: "database", message: `${demo} active demo user(s) (@demo.local) with the published demo password: deactivate or delete them` }
          : { level: "ok", key: "database", message: "is reachable and has no active demo users" },
      ];
    } finally {
      await prisma.$disconnect();
    }
  } catch (err) {
    return [{ level: "warn", key: "database", message: `could not be checked (${String(err?.message ?? err).split("\n")[0].slice(0, 120)})` }];
  }
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const file = path.join(root, ".env");
  const fromFile = fs.existsSync(file) ? parseEnvFile(fs.readFileSync(file, "utf8")) : {};
  const env = { ...fromFile, ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k in fromFile || /^(APP_URL|DATABASE_URL|TOKEN_|META_|AI_|OLLAMA_|GROQ_|CRON_|AUTOMATION_|ALLOW_|SHOW_)/.test(k))) };

  const results = [...checkEnv(env), ...(process.argv.includes("--no-db") ? [] : await checkDatabase(env))];
  const icon = { ok: "  ok  ", warn: " warn ", fail: " FAIL " };
  console.log("\nProduction readiness check\n");
  for (const r of results) console.log(`[${icon[r.level]}] ${r.key} ${r.message}`);
  const fails = results.filter((r) => r.level === "fail").length;
  const warns = results.filter((r) => r.level === "warn").length;
  console.log(`\n${fails} failing, ${warns} warning(s). ${fails ? "Fix the FAIL items before going public." : "No blockers found."}\n`);
  process.exit(fails ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
