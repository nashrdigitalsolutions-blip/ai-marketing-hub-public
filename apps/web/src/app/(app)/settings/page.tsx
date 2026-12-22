import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@aimh/database";
import { hasPermission, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES, type Role } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { cn, timeAgo } from "@/lib/utils";
import { ChangePasswordForm, OrganizationForm, SessionsCard, SystemStatus, TeamManager } from "./settings-client";

export const metadata: Metadata = { title: "Settings" };

const TABS = [
  { id: "profile", label: "Profile" },
  { id: "organization", label: "Workspace" },
  { id: "team", label: "Team & roles" },
  { id: "security", label: "Security" },
  { id: "system", label: "System status" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const session = await requireUser("settings:read");
  const { tab: rawTab } = await searchParams;
  const tab: TabId = (TABS.find((t) => t.id === rawTab)?.id ?? "profile") as TabId;
  const role = session.user.role as Role;
  const orgId = session.user.organizationId;

  return (
    <div>
      <PageHeader title="Settings" description="Manage your profile, workspace, team access and system configuration." />

      <div className="mb-6 flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/settings?tab=${t.id}`}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition",
              tab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "profile" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Your profile</CardTitle>
              <CardDescription>Signed in to {session.user.organizationName}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="divide-y text-sm">
                {[
                  ["Name", session.user.name],
                  ["Email", session.user.email],
                  ["Role", ROLE_LABELS[role]],
                  ["Session expires", session.expiresAt.toLocaleString("en")],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 py-2.5">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="text-right font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Change password</CardTitle>
              <CardDescription>All your other sessions will be signed out.</CardDescription>
            </CardHeader>
            <CardContent>
              <ChangePasswordForm />
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "organization" && (
        <OrganizationTab orgId={orgId} canEdit={hasPermission(role, "settings:write")} />
      )}

      {tab === "team" && <TeamTab orgId={orgId} role={role} currentUserId={session.user.id} />}

      {tab === "security" && (
        <div className="grid gap-4 xl:grid-cols-2">
          <SessionsCard />
          {hasPermission(role, "audit:read") ? <AuditCard orgId={orgId} /> : null}
        </div>
      )}

      {tab === "system" && <SystemStatus />}
    </div>
  );
}

async function OrganizationTab({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Workspace</CardTitle>
        <CardDescription>
          {canEdit ? "Settings shared by every brand in this workspace." : "Only owners and admins can change workspace settings."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <OrganizationForm
          canEdit={canEdit}
          initial={{ name: org.name, timezone: org.timezone, currency: org.currency, adSpendDailyLimit: Number(org.adSpendDailyLimit) }}
        />
      </CardContent>
    </Card>
  );
}

async function TeamTab({ orgId, role, currentUserId }: { orgId: string; role: Role; currentUserId: string }) {
  const users = await prisma.user.findMany({
    where: { organizationId: orgId },
    select: { id: true, name: true, email: true, role: true, status: true, lastLoginAt: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
  return (
    <div className="space-y-4">
      <TeamManager
        actorRole={role}
        currentUserId={currentUserId}
        canManage={hasPermission(role, "users:manage")}
        users={users.map((u) => ({ ...u, lastLoginAt: u.lastLoginAt?.toISOString() ?? null }))}
      />
      <Card>
        <CardHeader>
          <CardTitle>Role permissions</CardTitle>
          <CardDescription>Financial approvals (ad budgets, campaigns, sales offers) are limited to owners and admins.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {ROLES.map((r) => (
            <div key={r} className="rounded-xl border p-4">
              <Badge variant={r === "OWNER" || r === "ADMIN" ? "default" : "secondary"}>{ROLE_LABELS[r]}</Badge>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

async function AuditCard({ orgId }: { orgId: string }) {
  const logs = await prisma.auditLog.findMany({
    where: { organizationId: orgId },
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 15,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <CardDescription>Most recent security and configuration events</CardDescription>
      </CardHeader>
      <CardContent className="px-2">
        <ul className="divide-y">
          {logs.map((l) => (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              <code className="rounded bg-secondary px-1.5 py-0.5 text-[11.5px]">{l.action}</code>
              <span className="truncate text-muted-foreground">{l.user?.name ?? "System"}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{timeAgo(l.createdAt)}</span>
            </li>
          ))}
          {logs.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">No events yet</li>}
        </ul>
      </CardContent>
    </Card>
  );
}
