import { schedulePostSchema } from "@aimh/shared";
import { getOrgTimezone, schedulePost } from "@/lib/services/posts";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";

export const POST = apiHandler({ permission: "content:publish", body: schedulePostSchema }, async ({ session, params, meta, body }) => {
  const orgId = session.user.organizationId;
  const result = await schedulePost(orgId, params.id!, body, await getOrgTimezone(orgId));
  await auditPost(session, meta, "post.scheduled", params.id!, { scheduledAt: body.scheduledAt, accountIds: body.accountIds, recurrence: body.recurrence ?? null, occurrenceIds: result.occurrenceIds });
  return json(result);
});
