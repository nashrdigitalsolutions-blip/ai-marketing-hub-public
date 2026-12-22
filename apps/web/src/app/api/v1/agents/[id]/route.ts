import { updateAgentSettingSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { updateAgentSetting } from "@/lib/services/agents";

export const PATCH = apiHandler({ permission: "settings:write", body: updateAgentSettingSchema }, async ({ session, params, body, meta }) => {
  const agent = await updateAgentSetting(session.user.organizationId, params.id!, body);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "agent.updated",
    entityType: "ai_agent_setting",
    entityId: agent.id,
    metadata: { agentType: agent.agentType, brandId: agent.brandId, changes: body },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ agent });
});
