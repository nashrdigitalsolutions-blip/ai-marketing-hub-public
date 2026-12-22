import { apiHandler, json } from "@/lib/api";
import { automationKeyConfigured, listWorkflows } from "@/lib/services/automations";

export const GET = apiHandler({ permission: "automation:read" }, async ({ session }) =>
  json({ workflows: await listWorkflows(session.user.organizationId), apiKeyConfigured: automationKeyConfigured() }),
);
