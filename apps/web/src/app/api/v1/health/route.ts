import { prisma } from "@aimh/database";
import { aiConfigFromEnv, createAiProvider } from "@aimh/ai";
import { apiHandler, json } from "@/lib/api";
import { env } from "@/lib/env";

/**
 * Public liveness: database status only.
 * Authenticated callers also get AI provider and Meta integration status.
 */
export const GET = apiHandler({ auth: false }, async ({ session }) => {
  const started = Date.now();
  let database: { ok: boolean; latencyMs?: number; error?: string };
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = { ok: true, latencyMs: Date.now() - started };
  } catch {
    database = { ok: false, error: "Database unreachable" };
  }

  if (!session) return json({ status: database.ok ? "ok" : "degraded", database: { ok: database.ok } }, database.ok ? 200 : 503);

  const aiConfig = aiConfigFromEnv();
  const ai = await createAiProvider(aiConfig).health();
  return json({
    status: database.ok ? "ok" : "degraded",
    database,
    ai,
    meta: {
      mode: env.metaMode,
      appConfigured: Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET),
      graphVersion: process.env.META_GRAPH_VERSION ?? "v21.0",
    },
    tokenEncryptionConfigured: Boolean(process.env.TOKEN_ENCRYPTION_KEY && !process.env.TOKEN_ENCRYPTION_KEY.startsWith("replace-with")),
  });
});
