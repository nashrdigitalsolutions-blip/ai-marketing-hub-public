import { updateWorkflowSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { setWorkflowActive } from "@/lib/services/automations";

/** PATCH: turn a workflow on or off for this workspace. */
export const PATCH = apiHandler({ permission: "automation:manage", body: updateWorkflowSchema }, async ({ session, params, body, meta }) => {
  const wf = await setWorkflowActive(session.user.organizationId, params.key!, body.isActive);
  await audit({ organizationId: session.user.organizationId, userId: session.user.id, action: body.isActive ? "automation.enabled" : "automation.disabled", entityType: "automation_workflow", entityId: wf.id, metadata: { key: wf.key }, ipAddress: meta.ip, userAgent: meta.userAgent });
  return json({ workflow: { key: wf.key, isActive: wf.isActive } });
});
