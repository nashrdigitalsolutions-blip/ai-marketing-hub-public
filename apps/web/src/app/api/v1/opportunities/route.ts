import { createOpportunitySchema, pipelineQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { createOpportunity, getPipeline } from "@/lib/services/crm";

/** GET /api/v1/opportunities?brandId&ownerId&q — the pipeline board with totals. */
export const GET = apiHandler({ permission: "crm:read" }, async ({ session, req }) => {
  const parsed = pipelineQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  return json(await getPipeline(actorOf(session), parsed.data));
});

export const POST = apiHandler({ permission: "crm:write", body: createOpportunitySchema, rateLimit: { key: "deal-create", limit: 60 } }, async ({ session, body, meta }) => {
  const opportunity = await createOpportunity(actorOf(session), body);
  await auditCrm(session, meta, "opportunity.created", "opportunity", opportunity.id, { leadId: body.leadId, stage: opportunity.stage, value: opportunity.value });
  return json({ opportunity }, 201);
});
