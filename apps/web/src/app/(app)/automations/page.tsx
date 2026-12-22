import type { Metadata } from "next";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { automationKeyConfigured, listLogs, listWorkflows } from "@/lib/services/automations";
import { AutomationsClient } from "./automations-client";

export const metadata: Metadata = { title: "Automation Workflows" };

export default async function AutomationsPage() {
  const session = await requireUser("automation:read");
  const orgId = session.user.organizationId;
  const [workflows, logs] = await Promise.all([listWorkflows(orgId), listLogs(orgId, { limit: 40 })]);
  return (
    <AutomationsClient
      workflows={workflows}
      logs={logs}
      apiKeyConfigured={automationKeyConfigured()}
      appUrl={env.appUrl}
      canManage={hasPermission(session.user.role, "automation:manage")}
    />
  );
}
