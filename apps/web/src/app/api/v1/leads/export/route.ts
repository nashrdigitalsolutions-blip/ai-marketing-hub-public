import { leadListQuerySchema } from "@aimh/shared";
import { apiHandler, errors } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { exportLeadsCsv } from "@/lib/services/crm";

/** GET /api/v1/leads/export?<same filters as the list> → CSV download. Audited. */
export const GET = apiHandler({ permission: "crm:manage", rateLimit: { key: "lead-export", limit: 10 } }, async ({ session, req, meta }) => {
  const parsed = leadListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  const { csv, count, truncated } = await exportLeadsCsv(actorOf(session), parsed.data);
  const filters = { ...parsed.data } as Partial<typeof parsed.data>;
  delete filters.page;
  delete filters.limit;
  await auditCrm(session, meta, "lead.exported", "lead", "export", { count, truncated, filters });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${stamp}.csv"`,
      "Cache-Control": "no-store",
      "X-Export-Count": String(count),
    },
  });
});
