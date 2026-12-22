import { automationLogSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { authorizeAutomation } from "@/lib/automation-auth";
import { recordExternalRun } from "@/lib/services/automations";

/** POST /api/v1/automation/logs: n8n reports how a step it ran went (e.g. "report emailed"). */
export const POST = apiHandler({ auth: false, body: automationLogSchema, rateLimit: { key: "automation-log", limit: 120 } }, async ({ req, body }) => {
  authorizeAutomation(req);
  return json(await recordExternalRun(body), 201);
});
