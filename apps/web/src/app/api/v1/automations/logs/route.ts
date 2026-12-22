import { apiHandler, json } from "@/lib/api";
import { listLogs } from "@/lib/services/automations";

const STATUSES = new Set(["SUCCESS", "FAILED", "RUNNING", "SKIPPED"]);

/** GET /api/v1/automations/logs?workflow=&status=&before= */
export const GET = apiHandler({ permission: "automation:read" }, async ({ session, req }) => {
  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const before = sp.get("before");
  return json({
    logs: await listLogs(session.user.organizationId, {
      workflowKey: sp.get("workflow") || undefined,
      status: status && STATUSES.has(status) ? (status as "SUCCESS") : undefined,
      before: before && !Number.isNaN(Date.parse(before)) ? before : undefined,
      limit: 40,
    }),
  });
});
