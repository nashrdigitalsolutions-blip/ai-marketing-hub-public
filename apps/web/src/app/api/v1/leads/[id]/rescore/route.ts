import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/crm-audit";
import { rescoreLead } from "@/lib/services/crm";

/** Recomputes the AI lead score from the lead's signals (also used by n8n). */
export const POST = apiHandler({ permission: "crm:write", rateLimit: { key: "lead-rescore", limit: 60 } }, async ({ session, params }) => {
  return json({ lead: await rescoreLead(actorOf(session), params.id!) });
});
