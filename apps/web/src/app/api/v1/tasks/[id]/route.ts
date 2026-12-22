import { updateTaskSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf, auditCrm } from "@/lib/crm-audit";
import { deleteTask, updateTask } from "@/lib/services/crm";

export const PATCH = apiHandler({ permission: "crm:write", body: updateTaskSchema }, async ({ session, params, body, meta }) => {
  const task = await updateTask(actorOf(session), params.id!, body);
  await auditCrm(session, meta, "task.updated", "task", task.id, { fields: Object.keys(body), ...(body.status ? { status: body.status } : {}) });
  return json({ task });
});

export const DELETE = apiHandler({ permission: "crm:write" }, async ({ session, params, meta }) => {
  const res = await deleteTask(actorOf(session), params.id!);
  await auditCrm(session, meta, "task.deleted", "task", res.id);
  return json({ ok: true });
});
