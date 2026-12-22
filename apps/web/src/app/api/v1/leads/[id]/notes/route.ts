import { leadNoteSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/crm-audit";
import { addLeadNote } from "@/lib/services/crm";

export const POST = apiHandler({ permission: "crm:write", body: leadNoteSchema, rateLimit: { key: "lead-note", limit: 60 } }, async ({ session, params, body }) => {
  return json({ lead: await addLeadNote(actorOf(session), params.id!, body.text) }, 201);
});
