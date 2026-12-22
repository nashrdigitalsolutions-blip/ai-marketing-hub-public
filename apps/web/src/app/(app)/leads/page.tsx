import type { Metadata } from "next";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { actorOf } from "@/lib/crm-audit";
import { crmFormOptions, leadSummary, listLeads, listTasks } from "@/lib/services/crm";
import { getOrgTimezone } from "@/lib/services/posts";
import { getWorkspace } from "@/lib/workspace";
import { LeadsClient } from "./leads-client";

export const metadata: Metadata = { title: "CRM & Leads" };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("crm:read");
  const orgId = session.user.organizationId;
  const actor = actorOf(session);
  const sp = await searchParams;
  const ws = await getWorkspace(orgId);
  const brandId = ws.selectedBrand?.id ?? null;
  const accountId = ws.selectedAccount?.id ?? null;
  const scope = { ...(brandId ? { brandId } : {}), ...(accountId ? { accountId } : {}) };

  const [list, summary, myTasks, timeZone, options] = await Promise.all([
    listLeads(actor, { status: [], category: [], source: [], scope: "open", sort: "score", page: 1, limit: 25, ...scope }),
    leadSummary(orgId, brandId),
    listTasks(actor, { view: "mine", limit: 100, ...(brandId ? { brandId } : {}) }),
    getOrgTimezone(orgId),
    crmFormOptions(orgId, brandId),
  ]);
  // Nothing assigned to me: start on the team's due follow-ups instead of an empty list.
  const initialTaskView = myTasks.counts.mine === 0 ? "today" : "mine";
  const tasks = initialTaskView === "mine" ? myTasks : await listTasks(actor, { view: "today", limit: 100, ...(brandId ? { brandId } : {}) });

  return (
    <LeadsClient
      initial={{ ...list, summary }}
      initialTasks={tasks}
      initialTaskView={initialTaskView}
      initialTab={sp.tab === "tasks" ? "tasks" : "leads"}
      initialLeadId={sp.lead ?? null}
      brandId={brandId}
      accountId={accountId}
      timeZone={timeZone}
      team={options.team}
      brands={options.brands}
      products={options.products}
      can={{ write: hasPermission(session.user.role, "crm:write"), manage: hasPermission(session.user.role, "crm:manage") }}
    />
  );
}
