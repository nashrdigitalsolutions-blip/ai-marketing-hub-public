import { createLeadSchema, leadListQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { createLead, leadSummary, listLeads } from "@/lib/services/crm";

/** GET /api/v1/leads?q&status&category&source&assignee&followUp&scope&brandId&accountId&sort&page&limit */
export const GET = apiHandler({ permission: "crm:read" }, async ({ session, req }) => {
  const parsed = leadListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  const [list, summary] = await Promise.all([listLeads(actorOf(session), parsed.data), leadSummary(session.user.organizationId, parsed.data.brandId)]);
  return json({ ...list, summary });
});

export const POST = apiHandler({ permission: "crm:write", body: createLeadSchema, rateLimit: { key: "lead-create", limit: 60 } }, async ({ session, body, meta }) => {
  const lead = await createLead(actorOf(session), body);
  await auditCrm(session, meta, "lead.created", "lead", lead.id, { brandId: body.brandId, source: body.source });
  return json({ lead }, 201);
});
