import { prisma } from "@aimh/database";
import { apiHandler, json } from "@/lib/api";
import { authorizeAutomation } from "@/lib/automation-auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/automation/reports/latest: the newest workspace-wide daily
 * report of each workspace, ready to forward by email or chat. Contains
 * aggregate numbers and recommendations only — no customer messages or
 * contact details.
 */
export const GET = apiHandler({ auth: false, rateLimit: { key: "automation-read", limit: 60 } }, async ({ req }) => {
  authorizeAutomation(req);
  const orgs = await prisma.organization.findMany({ select: { id: true, name: true } });
  const reports = await Promise.all(
    orgs.map((o) => prisma.marketingReport.findFirst({ where: { organizationId: o.id, scope: "all", period: "DAILY" }, orderBy: { periodStart: "desc" } }).then((r) => ({ org: o, r }))),
  );
  return json({
    reports: reports
      .filter((x) => x.r)
      .map(({ org, r }) => ({
        organizationId: org.id,
        workspace: org.name,
        reportId: r!.id,
        title: r!.title,
        headline: r!.headline,
        narrative: r!.narrative,
        highlights: r!.highlights,
        concerns: r!.concerns,
        actions: r!.actions,
        simulated: r!.simulated,
        generatedBy: r!.generatedBy,
        periodStart: r!.periodStart.toISOString(),
        url: `${env.appUrl}/analytics?report=${r!.id}`,
      })),
  });
});
