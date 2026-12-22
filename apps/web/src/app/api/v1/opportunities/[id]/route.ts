import { updateOpportunitySchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { deleteOpportunity, updateOpportunity } from "@/lib/services/crm";

/** Move between stages (drag-and-drop), edit value, owner or close date. */
export const PATCH = apiHandler({ permission: "crm:write", body: updateOpportunitySchema }, async ({ session, params, body, meta }) => {
  const opportunity = await updateOpportunity(actorOf(session), params.id!, body);
  await auditCrm(session, meta, "opportunity.updated", "opportunity", opportunity.id, { ...body, expectedCloseDate: body.expectedCloseDate?.toISOString() ?? body.expectedCloseDate });
  return json({ opportunity });
});

export const DELETE = apiHandler({ permission: "crm:write" }, async ({ session, params, meta }) => {
  const res = await deleteOpportunity(actorOf(session), params.id!);
  await auditCrm(session, meta, "opportunity.deleted", "opportunity", res.id);
  return json({ ok: true });
});
