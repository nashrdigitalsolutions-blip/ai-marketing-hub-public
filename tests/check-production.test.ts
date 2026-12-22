import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import { checkEnv, parseEnvFile } from "../scripts/check-production.mjs";

type Result = { level: "ok" | "warn" | "fail"; key: string; message: string };
const KEY = Buffer.alloc(32, 7).toString("base64");
const good = {
  DATABASE_URL: "postgresql://aimh:s3cret@db.internal:5432/aimh",
  TOKEN_ENCRYPTION_KEY: KEY,
  APP_URL: "https://hub.example.org",
  ALLOW_REGISTRATION: "false",
  SHOW_DEMO_LOGINS: "false",
  CRON_SECRET: "c".repeat(32),
  AUTOMATION_API_KEY: "a".repeat(40),
  META_MODE: "mock",
  AI_PROVIDER: "ollama",
};
const levels = (env: Record<string, string>) => Object.fromEntries((checkEnv(env) as Result[]).map((r) => [r.key, r.level]));

describe("production readiness check", () => {
  it("passes a complete, safe configuration", () => {
    expect((checkEnv(good) as Result[]).filter((r) => r.level === "fail")).toEqual([]);
  });

  it("fails placeholders, weak keys and plain-HTTP public URLs", () => {
    const l = levels({ ...good, TOKEN_ENCRYPTION_KEY: "replace-with-32-byte-base64-key", AUTOMATION_API_KEY: "short", APP_URL: "http://hub.example.org", SHOW_DEMO_LOGINS: "true" });
    expect(l).toMatchObject({ TOKEN_ENCRYPTION_KEY: "fail", AUTOMATION_API_KEY: "fail", APP_URL: "fail", SHOW_DEMO_LOGINS: "fail" });
    expect(levels({ ...good, TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") }).TOKEN_ENCRYPTION_KEY).toBe("fail");
  });

  it("requires Meta app settings and HTTPS redirect in live mode", () => {
    const l = levels({ ...good, META_MODE: "live", META_OAUTH_REDIRECT_URI: "http://hub.example.org/cb" });
    expect(l).toMatchObject({ META_APP_ID: "fail", META_APP_SECRET: "fail", META_WEBHOOK_VERIFY_TOKEN: "fail", META_OAUTH_REDIRECT_URI: "fail" });
  });

  it("treats empty optional secrets as a disabled feature, not an error", () => {
    expect(levels({ ...good, CRON_SECRET: "", AUTOMATION_API_KEY: "" })).toMatchObject({ CRON_SECRET: "warn", AUTOMATION_API_KEY: "warn" });
  });

  it("never echoes secret values", () => {
    const text = JSON.stringify(checkEnv({ ...good, AUTOMATION_API_KEY: "s3cr3t-value-that-is-long-enough" }));
    expect(text).not.toContain("s3cr3t");
    expect(text).not.toContain(KEY);
  });

  it("parses .env files with comments and quotes", () => {
    expect(parseEnvFile('# c\nA=1\nB="two words"\nC=x # note\n')).toEqual({ A: "1", B: "two words", C: "x" });
  });
});
