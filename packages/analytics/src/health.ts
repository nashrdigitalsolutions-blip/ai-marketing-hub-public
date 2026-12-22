/**
 * Account Health Monitoring: re-checks every connected social account and
 * ad account from what is stored (token expiry, connection status, last
 * error), updates the token status when it changed, and tells the people who
 * can reconnect accounts. It never calls Meta with a password and never
 * reconnects anything by itself: reconnecting is an OAuth step a person does.
 */
import { prisma as defaultPrisma, type Prisma, type PrismaClient } from "@aimh/database";
import { computeTokenStatus, daysUntil } from "@aimh/meta";
import { hasPermission, type Role } from "@aimh/shared";

export const HEALTH_WORKFLOW_KEY = "account-health";

export interface HealthAlert {
  organizationId: string;
  kind: "social" | "ads";
  accountId: string;
  name: string;
  status: "EXPIRING" | "EXPIRED" | "ERROR";
  message: string;
}

export interface HealthResult {
  checked: number;
  changed: number;
  alerts: HealthAlert[];
}

export class AccountHealthMonitor {
  readonly prisma: PrismaClient;
  private readonly now: () => Date;
  private readonly log: (msg: string) => void;

  constructor(deps: { prisma?: PrismaClient; now?: () => Date; log?: (msg: string) => void } = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.error(m));
  }

  async run(opts: { organizationId?: string } = {}): Promise<HealthResult> {
    const db = this.prisma;
    const now = this.now();
    const orgFilter = opts.organizationId ? { organizationId: opts.organizationId } : {};
    const paused = new Set(
      (await db.automationWorkflow.findMany({ where: { key: HEALTH_WORKFLOW_KEY, isActive: false, ...orgFilter }, select: { organizationId: true } })).map((w) => w.organizationId),
    );
    const [social, ads] = await Promise.all([
      db.socialAccount.findMany({
        where: { status: { not: "DISCONNECTED" }, ...orgFilter },
        select: { id: true, organizationId: true, name: true, isMock: true, accessTokenEncrypted: true, tokenExpiresAt: true, tokenStatus: true, status: true },
      }),
      db.adAccount.findMany({
        where: { status: { not: "DISCONNECTED" }, ...orgFilter },
        select: { id: true, organizationId: true, name: true, isMock: true, accessTokenEncrypted: true, tokenExpiresAt: true, tokenStatus: true, status: true, accountStatus: true },
      }),
    ]);

    const alerts: HealthAlert[] = [];
    let changed = 0;
    let checked = 0;
    const describe = (status: string, expiresAt: Date | null) => {
      const d = daysUntil(expiresAt, now);
      return status === "EXPIRED" ? "Access has expired. Reconnect it to keep publishing and replying." : `Access expires in ${d === null ? "a few" : Math.max(d, 0)} day${d === 1 ? "" : "s"}. Reconnect it before then.`;
    };

    for (const a of social) {
      if (paused.has(a.organizationId)) continue;
      checked++;
      const next = computeTokenStatus(a.isMock || Boolean(a.accessTokenEncrypted), a.tokenExpiresAt, now);
      if (next === a.tokenStatus) continue;
      changed++;
      await db.socialAccount.update({
        where: { id: a.id },
        data: { tokenStatus: next, tokenCheckedAt: now, ...(next === "EXPIRED" ? { status: "EXPIRED" } : {}) },
      });
      if (next === "EXPIRING" || next === "EXPIRED") alerts.push({ organizationId: a.organizationId, kind: "social", accountId: a.id, name: a.name, status: next, message: describe(next, a.tokenExpiresAt) });
    }
    for (const a of ads) {
      if (paused.has(a.organizationId)) continue;
      checked++;
      const next = computeTokenStatus(a.isMock || Boolean(a.accessTokenEncrypted), a.tokenExpiresAt, now);
      if (next !== a.tokenStatus) {
        changed++;
        await db.adAccount.update({ where: { id: a.id }, data: { tokenStatus: next, ...(next === "EXPIRED" ? { status: "EXPIRED" } : {}) } });
        if (next === "EXPIRING" || next === "EXPIRED") alerts.push({ organizationId: a.organizationId, kind: "ads", accountId: a.id, name: a.name, status: next, message: describe(next, a.tokenExpiresAt) });
      }
    }

    if (alerts.length) await this.notify(alerts);
    const orgIds = new Set([...social, ...ads].map((a) => a.organizationId).filter((id) => !paused.has(id)));
    for (const orgId of orgIds) {
      const mine = alerts.filter((x) => x.organizationId === orgId);
      await this.logRun(orgId, mine.length ? `${mine.length} account${mine.length === 1 ? "" : "s"} need attention: ${mine.map((m) => m.name).join(", ")}` : "All accounts checked; nothing changed", { alerts: mine.length });
    }
    return { checked, changed, alerts };
  }

  private async notify(alerts: HealthAlert[]) {
    const orgIds = [...new Set(alerts.map((a) => a.organizationId))];
    const users = await this.prisma.user.findMany({ where: { organizationId: { in: orgIds }, status: "ACTIVE" }, select: { id: true, organizationId: true, role: true } });
    const data: Prisma.NotificationCreateManyInput[] = [];
    for (const a of alerts) {
      for (const u of users) {
        if (u.organizationId !== a.organizationId || !hasPermission(u.role as Role, "social:connect")) continue;
        data.push({
          organizationId: a.organizationId,
          userId: u.id,
          type: a.status === "EXPIRED" ? "account.expired" : "account.expiring",
          title: `${a.name}: ${a.status === "EXPIRED" ? "access expired" : "access expires soon"}`.slice(0, 200),
          body: a.message,
          href: a.kind === "ads" ? "/ads" : "/accounts",
          entityType: a.kind === "ads" ? "ad_account" : "social_account",
          entityId: a.accountId,
        });
      }
    }
    if (data.length) await this.prisma.notification.createMany({ data });
  }

  private async logRun(organizationId: string, message: string, payload: Record<string, unknown>) {
    try {
      const wf = await this.prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key: HEALTH_WORKFLOW_KEY } }, select: { id: true } });
      await this.prisma.automationLog.create({ data: { organizationId, workflowId: wf?.id ?? null, event: "accounts.checked", status: "SUCCESS", message, payload: payload as Prisma.InputJsonValue, durationMs: 0 } });
      if (wf) await this.prisma.automationWorkflow.update({ where: { id: wf.id }, data: { lastRunAt: this.now(), lastStatus: "SUCCESS" } });
    } catch (err) {
      this.log(`[health] could not write automation log: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
