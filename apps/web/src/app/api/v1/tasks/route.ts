import { createTaskSchema, taskListQuerySchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { createTask, listTasks } from "@/lib/services/crm";

/** GET /api/v1/tasks?view=mine|all|overdue|today|upcoming|done&brandId&leadId */
export const GET = apiHandler({ permission: "crm:read" }, async ({ session, req }) => {
  const parsed = taskListQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw errors.badRequest("Invalid filters", parsed.error.flatten().fieldErrors);
  return json(await listTasks(actorOf(session), parsed.data));
});

export const POST = apiHandler({ permission: "crm:write", body: createTaskSchema, rateLimit: { key: "task-create", limit: 60 } }, async ({ session, body, meta }) => {
  const task = await createTask(actorOf(session), body);
  await auditCrm(session, meta, "task.created", "task", task.id, { leadId: task.leadId });
  return json({ task }, 201);
});
