import { prisma } from "@aimh/database";
import { AppShell } from "@/components/layout/app-shell";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { getWorkspace } from "@/lib/workspace";
import { hasPermission } from "@aimh/shared";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireUser();
  const orgId = session.user.organizationId;
  const ws = await getWorkspace(orgId);
  const brandFilter = ws.selectedBrand ? { brandId: ws.selectedBrand.id } : {};

  const canCrm = hasPermission(session.user.role, "crm:read");
  const endOfToday = new Date(Date.now() + 24 * 3600_000);
  const [inbox, approvals, followUps, notifications] = await Promise.all([
    prisma.conversation.count({ where: { organizationId: orgId, ...brandFilter, status: { in: ["OPEN", "ESCALATED"] }, unreadCount: { gt: 0 } } }),
    prisma.approval.count({ where: { organizationId: orgId, ...brandFilter, status: "PENDING" } }),
    // My open follow-ups due within the next day (overdue included).
    canCrm ? prisma.task.count({ where: { organizationId: orgId, ...brandFilter, status: "OPEN", assignedToId: session.user.id, dueAt: { lt: endOfToday } } }) : 0,
    prisma.notification.count({ where: { organizationId: orgId, userId: session.user.id, readAt: null } }),
  ]);

  return (
    <AppShell
      user={{ name: session.user.name, email: session.user.email, role: session.user.role }}
      organizationName={session.user.organizationName}
      metaMode={env.metaMode}
      counts={{ inbox, approvals, followUps, notifications }}
      workspace={{
        brands: ws.brands,
        accounts: ws.accounts,
        selectedBrandId: ws.selectedBrand?.id ?? null,
        selectedAccountId: ws.selectedAccount?.id ?? null,
      }}
    >
      {children}
    </AppShell>
  );
}
