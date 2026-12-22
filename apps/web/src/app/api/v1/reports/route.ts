import { generateReportSchema, reportListQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { generateReport, listReports } from "@/lib/services/analytics";

export const maxDuration = 60;

/** GET /api/v1/reports?period=&brandId= : saved AI marketing reports. */
export const GET = apiHandler({ permission: "analytics:read" }, async ({ session, req }) => {
  const parsed = reportListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  return json({ reports: await listReports(session.user.organizationId, parsed.data) });
});

/** POST: generate (or regenerate) the report for the last complete day, week or month. */
export const POST = apiHandler(
  { permission: "automation:manage", body: generateReportSchema, rateLimit: { key: "report-generate", limit: 10 } },
  async ({ session, body, meta }) => {
    const report = await generateReport(session.user.organizationId, session.user.id, { period: body.period, brandId: body.brandId ?? null, useAi: body.useAi });
    await audit({ organizationId: session.user.organizationId, userId: session.user.id, action: "report.generated", entityType: "marketing_report", entityId: report.id, metadata: { period: body.period, generatedBy: report.generatedBy }, ipAddress: meta.ip, userAgent: meta.userAgent });
    return json({ report }, 201);
  },
);
