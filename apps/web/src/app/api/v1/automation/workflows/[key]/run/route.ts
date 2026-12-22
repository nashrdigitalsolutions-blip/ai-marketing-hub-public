import { z } from "zod";
import { apiHandler, errors, json } from "@/lib/api";
import { authorizeAutomation } from "@/lib/automation-auth";
import { isWorkflowKey, runWorkflow } from "@/lib/services/automations";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({ organizationId: z.string().min(1).optional() }).default({});

/**
 * POST /api/v1/automation/workflows/:key/run (Authorization: Bearer AUTOMATION_API_KEY)
 * Runs one workflow for every workspace where it is turned on (or one
 * workspace when organizationId is given). Used by the n8n workflows.
 */
export const POST = apiHandler({ auth: false, body: bodySchema, rateLimit: { key: "automation-run", limit: 120 } }, async ({ req, params, body }) => {
  authorizeAutomation(req);
  const key = params.key!;
  if (!isWorkflowKey(key)) throw errors.notFound("Unknown workflow key");
  const results = await runWorkflow(key, { organizationId: body.organizationId, trigger: "AUTOMATION" });
  return json({
    ok: results.every((r) => r.status !== "FAILED"),
    workflow: key,
    workspaces: results.length,
    succeeded: results.filter((r) => r.status === "SUCCESS").length,
    failed: results.filter((r) => r.status === "FAILED").length,
    skipped: results.filter((r) => r.status === "SKIPPED").length,
    results,
  });
});
