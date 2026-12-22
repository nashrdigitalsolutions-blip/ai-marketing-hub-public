import { createPostSchema } from "@aimh/shared";
import type { PostStatus } from "@aimh/database";
import { apiHandler, errors, json } from "@/lib/api";
import { auditPost } from "@/lib/post-audit";
import { createPost, listPosts } from "@/lib/services/posts";

const STATUSES: PostStatus[] = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "FAILED", "REJECTED"];

function parseDate(v: string | null, name: string) {
  if (!v) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw errors.badRequest(`Invalid ${name} date`);
  return d;
}

/** GET /api/v1/posts?brandId=&status=DRAFT,FAILED&from=&to=&q= */
export const GET = apiHandler({ permission: "content:read" }, async ({ session, req }) => {
  const sp = req.nextUrl.searchParams;
  const statuses = (sp.get("status") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (statuses.some((s) => !STATUSES.includes(s as PostStatus))) throw errors.badRequest("Unknown status filter");
  const from = parseDate(sp.get("from"), "from");
  const to = parseDate(sp.get("to"), "to");
  if (from && to && to.getTime() - from.getTime() > 62 * 86_400_000) throw errors.badRequest("Date range is limited to 62 days");
  const posts = await listPosts(session.user.organizationId, {
    brandId: sp.get("brandId"),
    statuses: statuses as PostStatus[],
    from,
    to,
    search: sp.get("q")?.slice(0, 100) || undefined,
    take: Number(sp.get("take")) || undefined,
  });
  return json({ posts });
});

/** Saves a draft. */
export const POST = apiHandler({ permission: "content:write", body: createPostSchema }, async ({ session, body, meta }) => {
  const post = await createPost(session.user.organizationId, session.user.id, body);
  await auditPost(session, meta, "post.created", post.id, { title: post.title, aiGenerated: post.aiGenerated, aiSimulated: post.aiSimulated });
  return json({ post }, 201);
});
