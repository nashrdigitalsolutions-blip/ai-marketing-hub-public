import { z } from "zod";
import { apiHandler, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";
import { getPost, processPostNow, retryFailed } from "@/lib/services/posts";

const retrySchema = z.object({ publicationId: z.string().min(1).optional() });

/** Re-queues failed publications and publishes them right away. Already-published accounts are never re-posted. */
export const POST = apiHandler({ permission: "content:publish", body: retrySchema }, async ({ session, params, body, meta }) => {
  const orgId = session.user.organizationId;
  const { ids } = await retryFailed(orgId, params.id!, body.publicationId);
  const outcomes = await processPostNow(orgId, params.id!);
  await auditPost(session, meta, "post.retry", params.id!, { publicationIds: ids, outcomes });
  return json({ post: await getPost(orgId, params.id!), outcomes });
});
