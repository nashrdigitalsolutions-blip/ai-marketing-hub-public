import { updateLeadSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { deleteLead, getLead, updateLead } from "@/lib/services/crm";

export const GET = apiHandler({ permission: "crm:read" }, async ({ session, params }) => {
  return json({ lead: await getLead(actorOf(session), params.id!) });
});

export const PATCH = apiHandler({ permission: "crm:write", body: updateLeadSchema }, async ({ session, params, body, meta }) => {
  const lead = await updateLead(actorOf(session), params.id!, body);
  // Field names only: contact details are kept out of the audit log.
  const fields = Object.keys(body).filter((k) => body[k as keyof typeof body] !== undefined);
  await auditCrm(session, meta, "lead.updated", "lead", lead.id, { fields, ...(body.status ? { status: body.status } : {}) });
  return json({ lead });
});

/** Deleting a lead removes its timeline, tasks and deals (crm:manage). */
export const DELETE = apiHandler({ permission: "crm:manage" }, async ({ session, params, meta }) => {
  const res = await deleteLead(actorOf(session), params.id!);
  await auditCrm(session, meta, "lead.deleted", "lead", res.id);
  return json({ ok: true });
});
