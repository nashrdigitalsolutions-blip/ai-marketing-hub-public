import { updateCustomerSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { auditInbox } from "@/lib/inbox-audit";
import { updateCustomer } from "@/lib/services/inbox";

/** Customer profile: only what the customer shared, plus consent and tags. */
export const PATCH = apiHandler({ permission: "inbox:reply", body: updateCustomerSchema }, async ({ session, params, body, meta }) => {
  const customer = await updateCustomer(session.user.organizationId, params.id!, body);
  await auditInbox(session, meta, "customer.updated", "customer", params.id!, { fields: Object.keys(body) });
  return json({ customer: { id: customer.id, name: customer.name, email: customer.email, phone: customer.phone, consentStatus: customer.consentStatus, tags: customer.tags, notes: customer.notes } });
});
