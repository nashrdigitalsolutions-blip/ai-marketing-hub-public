import "server-only";
import { randomUUID } from "node:crypto";
import { prisma, type Prisma, type PostStatus } from "@aimh/database";
import { checkContentClaims } from "@aimh/ai";
import { computeTokenStatus, metaConfigFromEnv, publishProblems } from "@aimh/meta";
import { Publisher, refreshPostStatus } from "@aimh/publisher";
import {
  composeCaption,
  recurrenceOccurrences,
  type CreatePostInput,
  type PostExtras,
  type SchedulePostInput,
  type UpdatePostInput,
} from "@aimh/shared";
import { errors } from "../errors";
import { buildBrandGroundingContext } from "./brands";

/**
 * Posts: drafts, approval, scheduling and publishing. Every function is
 * scoped to the caller's organization.
 *
 * Lifecycle: DRAFT -> PENDING_APPROVAL -> APPROVED -> SCHEDULED -> PUBLISHING
 * -> PUBLISHED | FAILED (or REJECTED). Only APPROVED content can be scheduled
 * or published, and editing approved content sends it back to DRAFT.
 */

const postInclude = {
  brand: { select: { name: true, primaryColor: true } },
  product: { select: { name: true } },
  createdBy: { select: { name: true } },
  publications: {
    include: { socialAccount: { select: { name: true, platform: true, isMock: true } } },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.PostInclude;

type PostWithRelations = Prisma.PostGetPayload<{ include: typeof postInclude }>;

export function toPostDto(p: PostWithRelations) {
  return {
    id: p.id,
    brandId: p.brandId,
    brandName: p.brand.name,
    brandColor: p.brand.primaryColor,
    productId: p.productId,
    productName: p.product?.name ?? null,
    createdByName: p.createdBy?.name ?? null,
    title: p.title,
    contentType: p.contentType,
    caption: p.caption,
    hashtags: p.hashtags,
    mediaUrls: p.mediaUrls,
    language: p.language,
    tone: p.tone,
    objective: p.objective,
    cta: p.cta,
    targetAudience: p.targetAudience,
    platformCaptions: (p.platformCaptions ?? {}) as { INSTAGRAM?: string; FACEBOOK?: string },
    extras: (p.extras ?? {}) as PostExtras,
    status: p.status,
    scheduledAt: p.scheduledAt?.toISOString() ?? null,
    approvedAt: p.approvedAt?.toISOString() ?? null,
    aiGenerated: p.aiGenerated,
    aiSimulated: p.aiSimulated,
    aiModel: p.aiModel,
    aiWarnings: p.aiWarnings,
    recurrenceGroupId: p.recurrenceGroupId,
    recurrenceRule: p.recurrenceRule,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    publications: p.publications.map((x) => ({
      id: x.id,
      socialAccountId: x.socialAccountId,
      accountName: x.socialAccount.name,
      platform: x.socialAccount.platform,
      status: x.status,
      scheduledAt: x.scheduledAt?.toISOString() ?? null,
      publishedAt: x.publishedAt?.toISOString() ?? null,
      permalink: x.permalink,
      externalPostId: x.externalPostId,
      lastError: x.lastError,
      attempts: x.attempts,
      nextAttemptAt: x.nextAttemptAt?.toISOString() ?? null,
      isMock: x.isMock,
    })),
  };
}
export type PostDto = ReturnType<typeof toPostDto>;

export async function getOrgTimezone(organizationId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  return org?.timezone || "Asia/Karachi";
}

async function loadPost(organizationId: string, id: string) {
  const post = await prisma.post.findFirst({ where: { id, organizationId }, include: postInclude });
  if (!post) throw errors.notFound("Post not found");
  return post;
}

export async function getPost(organizationId: string, id: string) {
  return toPostDto(await loadPost(organizationId, id));
}

export interface ListPostsOptions {
  brandId?: string | null;
  statuses?: PostStatus[];
  from?: Date;
  to?: Date;
  search?: string;
  take?: number;
}

export async function listPosts(organizationId: string, opts: ListPostsOptions = {}) {
  const where: Prisma.PostWhereInput = {
    organizationId,
    brand: { isActive: true },
    ...(opts.brandId ? { brandId: opts.brandId } : {}),
    ...(opts.statuses?.length ? { status: { in: opts.statuses } } : {}),
    ...(opts.from || opts.to ? { scheduledAt: { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lt: opts.to } : {}) } } : {}),
    ...(opts.search ? { OR: [{ title: { contains: opts.search, mode: "insensitive" } }, { caption: { contains: opts.search, mode: "insensitive" } }] } : {}),
  };
  const dated = Boolean(opts.from || opts.to);
  const posts = await prisma.post.findMany({
    where,
    include: postInclude,
    orderBy: dated ? [{ scheduledAt: "asc" }] : [{ updatedAt: "desc" }],
    take: Math.min(opts.take ?? 200, 500),
  });
  return posts.map(toPostDto);
}

export async function postCounts(organizationId: string, brandId?: string | null) {
  const rows = await prisma.post.groupBy({
    by: ["status"],
    where: { organizationId, brand: { isActive: true }, ...(brandId ? { brandId } : {}) },
    _count: { _all: true },
  });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<PostStatus, number>>;
}

// ───────────────────────────── Drafts ─────────────────────────────

async function assertBrandAndProduct(organizationId: string, brandId: string, productId?: string | null) {
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId }, select: { id: true, isActive: true } });
  if (!brand) throw errors.notFound("Brand not found");
  if (!brand.isActive) throw errors.badRequest("This brand is archived");
  if (productId) {
    const product = await prisma.product.findFirst({ where: { id: productId, organizationId, brandId }, select: { id: true } });
    if (!product) throw errors.badRequest("The product does not belong to this brand");
  }
}

type ContentFields = Pick<CreatePostInput, "title" | "caption" | "cta" | "platformCaptions" | "extras">;

/** Flags prices, discounts, stock or policy claims that the brand knowledge does not support. */
export async function contentWarnings(organizationId: string, brandId: string, c: ContentFields): Promise<string[]> {
  const text = [
    c.title,
    c.caption,
    c.cta ?? "",
    c.platformCaptions?.INSTAGRAM ?? "",
    c.platformCaptions?.FACEBOOK ?? "",
    c.extras?.productDescription ?? "",
    ...(c.extras?.slides ?? []).flatMap((s) => [s.heading, s.body]),
    ...(c.extras?.script ?? []).flatMap((s) => [s.voiceover, s.onScreenText]),
  ].join("\n");
  return checkContentClaims(text, await buildBrandGroundingContext(organizationId, brandId));
}

function draftData(input: Omit<CreatePostInput, "brandId" | "plannedAt">) {
  return {
    title: input.title,
    contentType: input.contentType,
    caption: input.caption,
    hashtags: input.hashtags,
    mediaUrls: input.mediaUrls,
    language: input.language,
    tone: input.tone,
    objective: input.objective ?? null,
    cta: input.cta,
    targetAudience: input.targetAudience,
    platformCaptions: input.platformCaptions as Prisma.InputJsonValue,
    extras: input.extras as Prisma.InputJsonValue,
    aiGenerated: input.aiGenerated,
    aiSimulated: input.aiGenerated && input.aiSimulated,
    aiModel: input.aiGenerated ? input.aiModel : null,
  };
}

export async function createPost(organizationId: string, userId: string, input: CreatePostInput) {
  await assertBrandAndProduct(organizationId, input.brandId, input.productId);
  const aiWarnings = await contentWarnings(organizationId, input.brandId, input);
  const post = await prisma.post.create({
    data: {
      organizationId,
      brandId: input.brandId,
      productId: input.productId ?? null,
      createdById: userId,
      ...draftData(input),
      aiWarnings,
      status: "DRAFT",
      scheduledAt: input.plannedAt ? new Date(input.plannedAt) : null,
    },
    include: postInclude,
  });
  return toPostDto(post);
}

export async function createDrafts(organizationId: string, userId: string, posts: CreatePostInput[]) {
  const out: PostDto[] = [];
  for (const p of posts) out.push(await createPost(organizationId, userId, p));
  return out;
}

const CONTENT_KEYS: (keyof UpdatePostInput)[] = [
  "title",
  "contentType",
  "caption",
  "hashtags",
  "mediaUrls",
  "language",
  "cta",
  "platformCaptions",
  "extras",
  "productId",
];

/**
 * Edits a post. Changing the content of approved or scheduled content sends
 * it back to DRAFT: pending publications are cancelled and it must be
 * approved again.
 */
export async function updatePost(organizationId: string, id: string, input: UpdatePostInput) {
  const post = await loadPost(organizationId, id);
  if (post.status === "PUBLISHING") throw errors.conflict("This post is being published right now");
  if (post.status === "PUBLISHED") throw errors.conflict("Published posts can't be edited. Duplicate it to make a new version.");
  if (post.publications.some((p) => p.status === "PUBLISHED")) {
    throw errors.conflict("This post is already live on at least one account. Duplicate it to make a new version.");
  }
  if (input.productId !== undefined) await assertBrandAndProduct(organizationId, post.brandId, input.productId);

  const contentChanged = CONTENT_KEYS.some((k) => input[k] !== undefined && JSON.stringify(input[k]) !== JSON.stringify((post as unknown as Record<string, unknown>)[k]));
  const needsReapproval = contentChanged && ["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "REJECTED"].includes(post.status);

  const merged = {
    title: input.title ?? post.title,
    caption: input.caption ?? post.caption,
    cta: input.cta !== undefined ? input.cta : post.cta,
    platformCaptions: (input.platformCaptions ?? post.platformCaptions) as ContentFields["platformCaptions"],
    extras: (input.extras ?? post.extras) as PostExtras,
  };
  const aiWarnings = contentChanged ? await contentWarnings(organizationId, post.brandId, merged) : post.aiWarnings;

  const data: Prisma.PostUpdateInput = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
    ...(input.caption !== undefined ? { caption: input.caption } : {}),
    ...(input.hashtags !== undefined ? { hashtags: input.hashtags } : {}),
    ...(input.mediaUrls !== undefined ? { mediaUrls: input.mediaUrls } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.tone !== undefined ? { tone: input.tone } : {}),
    ...(input.objective !== undefined ? { objective: input.objective } : {}),
    ...(input.cta !== undefined ? { cta: input.cta } : {}),
    ...(input.targetAudience !== undefined ? { targetAudience: input.targetAudience } : {}),
    ...(input.platformCaptions !== undefined ? { platformCaptions: input.platformCaptions as Prisma.InputJsonValue } : {}),
    ...(input.extras !== undefined ? { extras: input.extras as Prisma.InputJsonValue } : {}),
    ...(input.productId !== undefined ? { product: input.productId ? { connect: { id: input.productId } } : { disconnect: true } } : {}),
    aiWarnings,
  };
  // A planned date can be changed freely on unscheduled posts.
  if (input.plannedAt !== undefined && !["SCHEDULED", "FAILED"].includes(post.status)) {
    data.scheduledAt = input.plannedAt ? new Date(input.plannedAt) : null;
  }
  if (needsReapproval) {
    data.status = "DRAFT";
    data.approvedAt = null;
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (needsReapproval) {
      await tx.postPublication.updateMany({ where: { postId: id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "CANCELLED", nextAttemptAt: null } });
      await tx.approval.updateMany({
        where: { organizationId, entityType: "post", entityId: id, status: "PENDING" },
        data: { status: "EXPIRED", decisionNote: "Content was edited after the request; a new approval is needed." },
      });
    }
    return tx.post.update({ where: { id }, data, include: postInclude });
  });
  return { post: toPostDto(updated), resetToDraft: needsReapproval };
}

export async function deletePost(organizationId: string, id: string) {
  const post = await loadPost(organizationId, id);
  if (post.status === "PUBLISHING" || post.publications.some((p) => p.status === "PUBLISHED" || p.status === "PUBLISHING")) {
    throw errors.conflict("Posts that are live (or being published) can't be deleted; their history is kept for analytics.");
  }
  await prisma.$transaction([
    prisma.approval.updateMany({
      where: { organizationId, entityType: "post", entityId: id, status: "PENDING" },
      data: { status: "EXPIRED", decisionNote: "The post was deleted." },
    }),
    prisma.post.delete({ where: { id } }),
  ]);
  return { id, title: post.title };
}

/** Copies the content into a new draft (never the schedule or approval). */
export async function duplicatePost(organizationId: string, userId: string, id: string) {
  const p = await loadPost(organizationId, id);
  const copy = await prisma.post.create({
    data: {
      organizationId,
      brandId: p.brandId,
      productId: p.productId,
      createdById: userId,
      title: `Copy of ${p.title}`.slice(0, 140),
      contentType: p.contentType,
      caption: p.caption,
      hashtags: p.hashtags,
      mediaUrls: p.mediaUrls,
      language: p.language,
      tone: p.tone,
      objective: p.objective,
      cta: p.cta,
      targetAudience: p.targetAudience,
      platformCaptions: p.platformCaptions as Prisma.InputJsonValue,
      extras: p.extras as Prisma.InputJsonValue,
      aiGenerated: p.aiGenerated,
      aiSimulated: p.aiSimulated,
      aiModel: p.aiModel,
      aiWarnings: p.aiWarnings,
      status: "DRAFT",
    },
    include: postInclude,
  });
  return toPostDto(copy);
}

// ───────────────────────────── Approval ─────────────────────────────

function assertReady(post: PostWithRelations) {
  if (!post.caption.trim() && post.mediaUrls.length === 0) throw errors.badRequest("Add a caption or media before sending it for approval");
}

export async function submitForApproval(organizationId: string, userId: string, id: string) {
  const post = await loadPost(organizationId, id);
  if (!["DRAFT", "REJECTED"].includes(post.status)) throw errors.conflict(`A ${post.status.toLowerCase().replace("_", " ")} post can't be submitted`);
  assertReady(post);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.approval.create({
      data: {
        organizationId,
        brandId: post.brandId,
        requestedById: userId,
        type: "CONTENT_PUBLISH",
        status: "PENDING",
        riskLevel: post.aiWarnings.length > 0 ? "MEDIUM" : "LOW",
        title: `Publish "${post.title}"`,
        summary: post.caption.slice(0, 1000),
        aiReasoning: post.aiWarnings.length > 0 ? `Check before approving: ${post.aiWarnings.join(" ")}` : post.aiGenerated ? "AI-generated from brand knowledge; no unsupported claims found." : null,
        requestedByAgent: post.aiGenerated ? "Content Agent" : null,
        entityType: "post",
        entityId: post.id,
        payload: { postId: post.id },
      },
    });
    return tx.post.update({ where: { id }, data: { status: "PENDING_APPROVAL" }, include: postInclude });
  });
  return toPostDto(updated);
}

export async function approvePost(organizationId: string, userId: string, id: string, note?: string | null) {
  const post = await loadPost(organizationId, id);
  if (!["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(post.status)) throw errors.conflict("Only drafts and posts awaiting approval can be approved");
  assertReady(post);
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const pending = await tx.approval.updateMany({
      where: { organizationId, entityType: "post", entityId: id, status: "PENDING" },
      data: { status: "APPROVED", decidedById: userId, decidedAt: now, decisionNote: note ?? null },
    });
    if (pending.count === 0) {
      // Approved directly by a manager: keep a record of the decision anyway.
      await tx.approval.create({
        data: {
          organizationId,
          brandId: post.brandId,
          requestedById: userId,
          decidedById: userId,
          type: "CONTENT_PUBLISH",
          status: "APPROVED",
          riskLevel: post.aiWarnings.length > 0 ? "MEDIUM" : "LOW",
          title: `Publish "${post.title}"`,
          summary: post.caption.slice(0, 1000),
          entityType: "post",
          entityId: id,
          payload: { postId: id },
          decisionNote: note ?? null,
          decidedAt: now,
        },
      });
    }
    return tx.post.update({ where: { id }, data: { status: "APPROVED", approvedAt: now }, include: postInclude });
  });
  return toPostDto(updated);
}

export async function rejectPost(organizationId: string, userId: string, id: string, note?: string | null) {
  const post = await loadPost(organizationId, id);
  if (post.status !== "PENDING_APPROVAL") throw errors.conflict("Only posts awaiting approval can be rejected");
  const updated = await prisma.$transaction(async (tx) => {
    await tx.approval.updateMany({
      where: { organizationId, entityType: "post", entityId: id, status: "PENDING" },
      data: { status: "REJECTED", decidedById: userId, decidedAt: new Date(), decisionNote: note ?? null },
    });
    return tx.post.update({ where: { id }, data: { status: "REJECTED" }, include: postInclude });
  });
  return toPostDto(updated);
}

// ───────────────────────────── Scheduling ─────────────────────────────

const SCHEDULABLE: PostStatus[] = ["APPROVED", "SCHEDULED", "FAILED"];
/** Posting times are whole minutes. */
const toMinute = (iso: string) => new Date(Math.floor(new Date(iso).getTime() / 60_000) * 60_000);

/** Allow a small clock skew for "now". */
const PAST_TOLERANCE_MS = 2 * 60_000;

async function resolveTargetAccounts(organizationId: string, post: PostWithRelations, accountIds: string[]) {
  const unique = [...new Set(accountIds)];
  const accounts = await prisma.socialAccount.findMany({ where: { organizationId, id: { in: unique } } });
  if (accounts.length !== unique.length) throw errors.badRequest("One or more accounts were not found");
  const now = new Date();
  const problems: string[] = [];
  const warnings: string[] = [];
  const cfg = metaConfigFromEnv();
  for (const a of accounts) {
    if (a.brandId !== post.brandId) problems.push(`${a.name} belongs to another brand`);
    else if (a.status === "DISCONNECTED") problems.push(`${a.name} is disconnected`);
    else if (computeTokenStatus(Boolean(a.accessTokenEncrypted) || a.isMock, a.tokenExpiresAt, now) === "EXPIRED" || a.status === "EXPIRED") {
      problems.push(`${a.name} needs to be reconnected (token expired)`);
    } else {
      const caption = composeCaption(post, a.platform);
      const issues = publishProblems(a.platform, post.contentType, post.mediaUrls, caption);
      const simulated = a.isMock || !a.accessTokenEncrypted || cfg.mode === "mock";
      if (issues.length > 0) {
        if (simulated) warnings.push(`${a.name} (simulated): ${issues.join("; ")} — this would be rejected by Meta in live mode.`);
        else problems.push(`${a.name}: ${issues.join("; ")}`);
      }
    }
  }
  if (problems.length > 0) throw errors.badRequest(`Can't publish to: ${problems.join(". ")}`);
  return { accounts, warnings };
}

/**
 * Creates or updates one publication per account, never duplicating a
 * (post, account) pair. Accounts that already have this post live are skipped.
 */
async function upsertPublications(
  tx: Prisma.TransactionClient,
  organizationId: string,
  postId: string,
  accounts: { id: string; name: string; isMock: boolean }[],
  scheduledAt: Date,
) {
  const existing = await tx.postPublication.findMany({ where: { postId } });
  const byAccount = new Map(existing.map((e) => [e.socialAccountId, e]));
  const skipped: string[] = [];
  let queued = 0;
  for (const a of accounts) {
    const e = byAccount.get(a.id);
    if (e?.status === "PUBLISHED") {
      skipped.push(`Already published to ${a.name}`);
      continue;
    }
    if (e?.status === "PUBLISHING") throw errors.conflict(`Publishing to ${a.name} is in progress`);
    if (e) {
      await tx.postPublication.update({
        where: { id: e.id },
        data: { status: "PENDING", scheduledAt, attempts: 0, nextAttemptAt: null, lastError: null, lockedAt: null, mediaContainerId: null, isMock: a.isMock },
      });
    } else {
      await tx.postPublication.create({
        data: { organizationId, postId, socialAccountId: a.id, status: "PENDING", scheduledAt, idempotencyKey: `${postId}:${a.id}`, isMock: a.isMock },
      });
    }
    queued++;
  }
  // Accounts no longer selected: cancel what hasn't gone out.
  const keep = new Set(accounts.map((a) => a.id));
  await tx.postPublication.updateMany({
    where: { postId, socialAccountId: { notIn: [...keep] }, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "CANCELLED", nextAttemptAt: null },
  });
  return { skipped, queued };
}

export async function schedulePost(organizationId: string, id: string, input: SchedulePostInput, timeZone: string) {
  const post = await loadPost(organizationId, id);
  if (!SCHEDULABLE.includes(post.status)) {
    throw errors.conflict(post.status === "PUBLISHED" ? "This post is already published" : "Only approved content can be scheduled. Approve it first.");
  }
  const when = toMinute(input.scheduledAt);
  if (when.getTime() < Date.now() - PAST_TOLERANCE_MS) throw errors.badRequest("Choose a time in the future");
  const { accounts, warnings } = await resolveTargetAccounts(organizationId, post, input.accountIds);

  const occurrences = input.recurrence ? recurrenceOccurrences(when, timeZone, input.recurrence.frequency, input.recurrence.count) : [when];
  const groupId = input.recurrence ? (post.recurrenceGroupId ?? randomUUID()) : post.recurrenceGroupId;
  const rule = input.recurrence ? `${input.recurrence.frequency} x${input.recurrence.count}` : post.recurrenceRule;

  const result = await prisma.$transaction(async (tx) => {
    const { skipped, queued } = await upsertPublications(tx, organizationId, id, accounts, when);
    if (queued === 0) throw errors.conflict("This post is already published to every selected account");
    await tx.post.update({ where: { id }, data: { status: "SCHEDULED", scheduledAt: when, recurrenceGroupId: groupId, recurrenceRule: rule } });

    // Each further occurrence is its own post (same approved content), so it can be moved or cancelled on its own.
    const occurrenceIds: string[] = [];
    for (const at of occurrences.slice(1)) {
      const copy = await tx.post.create({
        data: {
          organizationId,
          brandId: post.brandId,
          productId: post.productId,
          createdById: post.createdById,
          title: post.title,
          contentType: post.contentType,
          caption: post.caption,
          hashtags: post.hashtags,
          mediaUrls: post.mediaUrls,
          language: post.language,
          tone: post.tone,
          objective: post.objective,
          cta: post.cta,
          targetAudience: post.targetAudience,
          platformCaptions: post.platformCaptions as Prisma.InputJsonValue,
          extras: post.extras as Prisma.InputJsonValue,
          aiGenerated: post.aiGenerated,
          aiSimulated: post.aiSimulated,
          aiModel: post.aiModel,
          aiWarnings: post.aiWarnings,
          approvedAt: post.approvedAt,
          status: "SCHEDULED",
          scheduledAt: at,
          recurrenceGroupId: groupId,
          recurrenceRule: rule,
        },
      });
      await upsertPublications(tx, organizationId, copy.id, accounts, at);
      occurrenceIds.push(copy.id);
    }
    return { skipped, occurrenceIds };
  });

  return { post: await getPost(organizationId, id), warnings, skipped: result.skipped, occurrences: occurrences.length, occurrenceIds: result.occurrenceIds };
}

/** Moves a post to a new time (drag-and-drop). Unscheduled posts just get a new planned date. */
export async function reschedulePost(organizationId: string, id: string, scheduledAtIso: string, canPublish: boolean) {
  const post = await loadPost(organizationId, id);
  const when = toMinute(scheduledAtIso);
  if (post.status === "PUBLISHED" || post.status === "PUBLISHING") throw errors.conflict("Published posts can't be moved");
  if (post.status === "SCHEDULED" || post.status === "FAILED") {
    if (!canPublish) throw errors.forbidden("You don't have permission to move scheduled posts");
    if (when.getTime() < Date.now() - PAST_TOLERANCE_MS) throw errors.badRequest("Scheduled posts can only move to a future time");
    await prisma.$transaction(async (tx) => {
      const moved = await tx.postPublication.updateMany({
        where: { postId: id, status: { in: ["PENDING", "FAILED"] } },
        data: { status: "PENDING", scheduledAt: when, attempts: 0, nextAttemptAt: null, lastError: null, lockedAt: null },
      });
      if (moved.count === 0) throw errors.conflict("Nothing left to reschedule on this post");
      await tx.post.update({ where: { id }, data: { scheduledAt: when } });
      await refreshPostStatus(tx, id);
    });
  } else {
    await prisma.post.update({ where: { id }, data: { scheduledAt: when } });
  }
  return getPost(organizationId, id);
}

/** Cancels what hasn't been published yet and returns the post to APPROVED. */
export async function unschedulePost(organizationId: string, id: string) {
  const post = await loadPost(organizationId, id);
  if (!["SCHEDULED", "FAILED"].includes(post.status)) throw errors.conflict("This post isn't scheduled");
  await prisma.$transaction(async (tx) => {
    await tx.postPublication.updateMany({ where: { postId: id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "CANCELLED", nextAttemptAt: null } });
    const live = await tx.postPublication.count({ where: { postId: id, status: "PUBLISHED" } });
    if (live > 0) await refreshPostStatus(tx, id);
    else await tx.post.update({ where: { id }, data: { status: "APPROVED" } });
  });
  return getPost(organizationId, id);
}

/** Puts failed publications back in the queue, due now. Published accounts are never touched. */
export async function retryFailed(organizationId: string, id: string, publicationId?: string) {
  const post = await loadPost(organizationId, id);
  const failed = post.publications.filter((p) => p.status === "FAILED" && (!publicationId || p.id === publicationId));
  if (failed.length === 0) throw errors.conflict("There is nothing to retry on this post");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.postPublication.updateMany({
      where: { id: { in: failed.map((f) => f.id) }, status: "FAILED" },
      data: { status: "PENDING", scheduledAt: now, attempts: 0, nextAttemptAt: null, lastError: null, lockedAt: null },
    });
    await refreshPostStatus(tx, id);
  });
  return { ids: failed.map((f) => f.id) };
}

/** Publishes now: queues the accounts and processes them immediately (the worker would pick them up too). */
export async function publishNow(organizationId: string, id: string, accountIds: string[], timeZone: string) {
  const scheduled = await schedulePost(organizationId, id, { scheduledAt: new Date().toISOString(), accountIds, recurrence: null }, timeZone);
  const outcomes = await processPostNow(organizationId, id);
  return { post: await getPost(organizationId, id), warnings: scheduled.warnings, skipped: scheduled.skipped, outcomes };
}

/** Runs the publisher for this post's due publications right away. */
export async function processPostNow(organizationId: string, id: string) {
  const due = await prisma.postPublication.findMany({
    where: { organizationId, postId: id, status: "PENDING", scheduledAt: { lte: new Date(Date.now() + 1000) } },
    select: { id: true },
  });
  const publisher = new Publisher();
  const outcomes: string[] = [];
  for (const d of due) outcomes.push(await publisher.processPublication(d.id));
  return outcomes;
}
