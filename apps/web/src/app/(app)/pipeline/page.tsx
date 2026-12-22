import type { Metadata } from "next";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { actorOf } from "@/lib/crm-audit";
import { crmFormOptions, getPipeline } from "@/lib/services/crm";
import { getOrgTimezone } from "@/lib/services/posts";
import { getWorkspace } from "@/lib/workspace";
import { PipelineClient } from "./pipeline-client";

export const metadata: Metadata = { title: "Sales Pipeline" };

export default async function PipelinePage() {
  const session = await requireUser("crm:read");
  const orgId = session.user.organizationId;
  const ws = await getWorkspace(orgId);
  const brandId = ws.selectedBrand?.id ?? null;
  const [pipeline, timeZone, options] = await Promise.all([
    getPipeline(actorOf(session), { ...(brandId ? { brandId } : {}) }),
    getOrgTimezone(orgId),
    crmFormOptions(orgId, brandId),
  ]);
  return (
    <PipelineClient
      initial={pipeline}
      brandId={brandId}
      timeZone={timeZone}
      team={options.team}
      products={options.products}
      can={{ write: hasPermission(session.user.role, "crm:write"), manage: hasPermission(session.user.role, "crm:manage") }}
    />
  );
}
