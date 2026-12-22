import type { Metadata } from "next";
import { prisma } from "@aimh/database";
import { COMMENT_VIEWS, hasPermission, type CommentView } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { commentSummary, listComments } from "@/lib/services/comments";
import { getWorkspace } from "@/lib/workspace";
import { CommentsClient } from "./comments-client";

export const metadata: Metadata = { title: "Comments" };

export default async function CommentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("inbox:read");
  const orgId = session.user.organizationId;
  const sp = await searchParams;
  const view: CommentView = COMMENT_VIEWS.includes(sp.view as CommentView) ? (sp.view as CommentView) : "all";
  const ws = await getWorkspace(orgId);
  const brandId = ws.selectedBrand?.id ?? null;
  const accountId = ws.selectedAccount?.id ?? null;
  const scope = { ...(brandId ? { brandId } : {}), ...(accountId ? { accountId } : {}) };

  const [list, summary, accounts, agents] = await Promise.all([
    listComments(orgId, { view, page: 1, limit: 30, ...scope }),
    commentSummary(orgId, { brandId, accountId }),
    prisma.socialAccount.findMany({
      where: { organizationId: orgId, status: { not: "DISCONNECTED" }, ...(brandId ? { brandId } : {}) },
      select: { id: true, name: true, platform: true, isMock: true, brand: { select: { name: true } } },
      orderBy: [{ brand: { name: "asc" } }, { platform: "asc" }],
    }),
    prisma.aiAgentSetting.findMany({
      where: { organizationId: orgId, agentType: "COMMENT", ...(brandId ? { brandId } : {}) },
      select: { isEnabled: true, autoExecute: true, confidenceThreshold: true, brand: { select: { name: true } } },
    }),
  ]);

  return (
    <CommentsClient
      initial={{ ...list, summary }}
      initialView={view}
      scope={scope}
      can={{ reply: hasPermission(session.user.role, "inbox:reply"), agents: hasPermission(session.user.role, "settings:write") }}
      simAccounts={accounts
        .filter((a) => a.isMock || env.metaMode === "mock")
        .map((a) => ({ id: a.id, name: a.name, platform: a.platform, brandName: a.brand.name, isMock: a.isMock }))}
      agents={agents.map((a) => ({ brand: a.brand.name, isEnabled: a.isEnabled, autoExecute: a.autoExecute, threshold: a.confidenceThreshold }))}
    />
  );
}
