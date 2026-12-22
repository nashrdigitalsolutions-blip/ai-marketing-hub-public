import { prisma } from "@aimh/database";
import { apiHandler, json } from "@/lib/api";
import { authorizeAutomation } from "@/lib/automation-auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/automation/approvals/pending: per-workspace counts of what is
 * waiting in the Approval Center, for reminder messages. Titles only; the
 * details stay in the app behind login.
 */
export const GET = apiHandler({ auth: false, rateLimit: { key: "automation-read", limit: 60 } }, async ({ req }) => {
  authorizeAutomation(req);
  const now = new Date();
  const [orgs, pending] = await Promise.all([
    prisma.organization.findMany({ select: { id: true, name: true } }),
    prisma.approval.findMany({
      where: { status: "PENDING" },
      select: { id: true, organizationId: true, type: true, riskLevel: true, title: true, createdAt: true, expiresAt: true },
      orderBy: [{ riskLevel: "desc" }, { createdAt: "asc" }],
    }),
  ]);
  return json({
    workspaces: orgs
      .map((o) => {
        const mine = pending.filter((p) => p.organizationId === o.id);
        return {
          organizationId: o.id,
          workspace: o.name,
          pending: mine.length,
          highRisk: mine.filter((p) => p.riskLevel === "HIGH").length,
          expiringWithin24h: mine.filter((p) => p.expiresAt && p.expiresAt.getTime() - now.getTime() < 86_400_000).length,
          oldestCreatedAt: mine.length ? new Date(Math.min(...mine.map((p) => p.createdAt.getTime()))).toISOString() : null,
          top: mine.slice(0, 5).map((p) => ({ type: p.type, riskLevel: p.riskLevel, title: p.title, url: `${env.appUrl}/approvals?id=${p.id}` })),
          url: `${env.appUrl}/approvals`,
        };
      })
      .filter((w) => w.pending > 0),
  });
});
