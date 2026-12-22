import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { isWorkflowKey, runWorkflow } from "@/lib/services/automations";

export const maxDuration = 60;

/** POST: run a workflow now for this workspace (same code n8n triggers). */
export const POST = apiHandler({ permission: "automation:manage", rateLimit: { key: "automation-manual", limit: 20 } }, async ({ session, params, meta }) => {
  const key = params.key!;
  if (!isWorkflowKey(key)) throw errors.notFound("Unknown workflow");
  const [r] = await runWorkflow(key, { organizationId: session.user.organizationId, trigger: "MANUAL" });
  await audit({ organizationId: session.user.organizationId, userId: session.user.id, action: "automation.run", entityType: "automation_workflow", metadata: { key, status: r!.status }, ipAddress: meta.ip, userAgent: meta.userAgent });
  if (r!.status === "FAILED") throw errors.badRequest(`The run failed: ${r!.message}`);
  return json(r);
});
