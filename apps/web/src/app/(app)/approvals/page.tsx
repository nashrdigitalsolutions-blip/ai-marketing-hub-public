import type { Metadata } from "next";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { actorOf } from "@/lib/ads-audit";
import { listApprovals } from "@/lib/services/approvals";
import { getWorkspace } from "@/lib/workspace";
import { ApprovalsClient } from "./approvals-client";

export const metadata: Metadata = { title: "Approval Center" };

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("approval:read");
  const sp = await searchParams;
  const ws = await getWorkspace(session.user.organizationId);
  const brandId = ws.selectedBrand?.id;
  const initial = await listApprovals(actorOf(session), { view: "pending", page: 1, limit: 25, ...(brandId ? { brandId } : {}) });
  return (
    <ApprovalsClient
      initial={initial}
      brandId={brandId ?? null}
      brandName={ws.selectedBrand?.name ?? null}
      openId={sp.id ?? null}
      can={{ bulk: hasPermission(session.user.role, "approval:decide"), financial: hasPermission(session.user.role, "approval:decide_financial") }}
    />
  );
}
