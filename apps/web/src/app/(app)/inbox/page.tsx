import type { Metadata } from "next";
import { prisma } from "@aimh/database";
import { hasPermission, INBOX_VIEWS, type InboxView } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { getConversation, inboxCounts, listConversations, type ConversationDetail } from "@/lib/services/inbox";
import { getOrgTimezone } from "@/lib/services/posts";
import { getWorkspace } from "@/lib/workspace";
import { InboxClient } from "./inbox-client";

export const metadata: Metadata = { title: "Unified Inbox" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("inbox:read");
  const orgId = session.user.organizationId;
  const userId = session.user.id;
  const sp = await searchParams;
  const view: InboxView = INBOX_VIEWS.includes(sp.view as InboxView) ? (sp.view as InboxView) : "all";
  const ws = await getWorkspace(orgId);
  const brandId = ws.selectedBrand?.id ?? null;
  const accountId = ws.selectedAccount?.id ?? null;

  const [list, counts, timeZone, team, accounts] = await Promise.all([
    listConversations(orgId, userId, { view, limit: 40, ...(brandId ? { brandId } : {}), ...(accountId ? { accountId } : {}) }),
    inboxCounts(orgId, userId, brandId),
    getOrgTimezone(orgId),
    prisma.user.findMany({ where: { organizationId: orgId, status: "ACTIVE", role: { not: "VIEWER" } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.socialAccount.findMany({
      where: { organizationId: orgId, status: { not: "DISCONNECTED" }, ...(brandId ? { brandId } : {}) },
      select: { id: true, name: true, platform: true, isMock: true, brand: { select: { name: true } } },
      orderBy: [{ brand: { name: "asc" } }, { platform: "asc" }],
    }),
  ]);

  let selected: ConversationDetail | null = null;
  if (sp.c) selected = await getConversation(orgId, sp.c).catch(() => null);

  return (
    <InboxClient
      initial={{ ...list, counts }}
      initialView={view}
      initialSelected={selected}
      brandId={brandId}
      accountId={accountId}
      timeZone={timeZone}
      team={team}
      simAccounts={accounts
        .filter((a) => a.isMock || env.metaMode === "mock")
        .map((a) => ({ id: a.id, name: a.name, platform: a.platform, isMock: a.isMock, brandName: a.brand.name }))}
      metaMode={env.metaMode}
      can={{ reply: hasPermission(session.user.role, "inbox:reply"), configure: hasPermission(session.user.role, "settings:read") }}
    />
  );
}
