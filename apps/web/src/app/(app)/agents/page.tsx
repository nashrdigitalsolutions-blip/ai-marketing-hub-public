import type { Metadata } from "next";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { BUILT_THROUGH_PHASE } from "@/lib/navigation";
import { agentActivity, aiHealth, listAgentSettings } from "@/lib/services/agents";
import { getOrgTimezone } from "@/lib/services/posts";
import { getWorkspace } from "@/lib/workspace";
import { AgentsClient } from "./agents-client";

export const metadata: Metadata = { title: "AI Agents" };

export default async function AgentsPage() {
  const session = await requireUser("settings:read");
  const orgId = session.user.organizationId;
  const ws = await getWorkspace(orgId);
  const [groups, activity, ai, timeZone] = await Promise.all([
    listAgentSettings(orgId, ws.selectedBrand?.id ?? null),
    agentActivity(orgId),
    aiHealth(),
    getOrgTimezone(orgId),
  ]);
  return (
    <AgentsClient
      groups={groups}
      activity={activity}
      ai={ai}
      builtThroughPhase={BUILT_THROUGH_PHASE}
      canEdit={hasPermission(session.user.role, "settings:write")}
      timeZone={timeZone}
    />
  );
}
