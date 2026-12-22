/**
 * Background publisher. Shared by the worker process (apps/worker), the cron
 * endpoint and the "Publish now" action so every path follows the same rules:
 *
 * - A publication is claimed with an atomic compare-and-set
 *   (PENDING -> PUBLISHING). Two workers can never claim the same row.
 * - One row per (post, account) plus a unique idempotency key: a post is never
 *   published twice to the same account.
 * - Writes whose outcome is unknown (timeout after sending) are never retried
 *   automatically; they are marked FAILED with a note to check the platform.
 * - Temporary errors retry with backoff; content and token errors fail at once.
 */
import { prisma as defaultPrisma, type PrismaClient, type Prisma } from "@aimh/database";
import {
  classifyPublishError,
  createGraphClient,
  GraphPublisher,
  liveConfigProblems,
  metaConfigFromEnv,
  MockPublisher,
  type MetaConfig,
  type MetaPublisher,
  type PublishContentType,
} from "@aimh/meta";
import { composeCaption } from "@aimh/shared";
import { decryptSecret } from "@aimh/shared/server";

export const MAX_ATTEMPTS = 4;
/** Delay before retry n (after attempt n failed). */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** A PUBLISHING row older than this was abandoned by a crashed worker. */
export const STALE_LOCK_MS = 10 * 60_000;

export interface PublisherDeps {
  prisma?: PrismaClient;
  metaConfig?: MetaConfig;
  now?: () => Date;
  /** Override publishers (tests). */
  mockPublisher?: MetaPublisher;
  livePublisher?: MetaPublisher;
  log?: (msg: string) => void;
}

export interface RunSummary {
  claimed: number;
  published: number;
  retrying: number;
  failed: number;
  recovered: number;
}

export type PublicationOutcome = "published" | "retrying" | "failed" | "skipped";

function retryDelay(attempts: number): number {
  return RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)]!;
}

function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.slice(0, 500);
}

export class Publisher {
  private readonly prisma: PrismaClient;
  private readonly cfg: MetaConfig;
  private readonly now: () => Date;
  private readonly mock: MetaPublisher;
  private live: MetaPublisher | undefined;
  private readonly log: (msg: string) => void;

  constructor(deps: PublisherDeps = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.cfg = deps.metaConfig ?? metaConfigFromEnv();
    this.now = deps.now ?? (() => new Date());
    this.mock = deps.mockPublisher ?? new MockPublisher();
    this.live = deps.livePublisher;
    this.log = deps.log ?? (() => {});
  }

  private livePublisher(): MetaPublisher {
    if (!this.live) {
      const problems = liveConfigProblems(this.cfg);
      if (problems.length > 0) throw new Error(`Live Meta mode is not configured: ${problems.join(", ")}`);
      this.live = new GraphPublisher(createGraphClient(this.cfg));
    }
    return this.live;
  }

  /**
   * Failed Publishing Retry System: gives publications that ran out of
   * automatic retries because of temporary errors (network, rate limits,
   * Meta outages) exactly one more attempt, at least 30 minutes later and
   * within 24 hours. Never retried automatically: posts that may already be
   * live (unknown outcome), token problems, content Meta rejected, and
   * accounts that are not connected — those need a person.
   */
  async requeueFailed(opts: { limit?: number; organizationId?: string } = {}): Promise<{ requeued: number; needsPerson: number }> {
    const now = this.now();
    const failed = await this.prisma.postPublication.findMany({
      where: {
        status: "FAILED",
        updatedAt: { gte: new Date(now.getTime() - 24 * 3600_000), lte: new Date(now.getTime() - 30 * 60_000) },
        ...(opts.organizationId ? { organizationId: opts.organizationId } : {}),
      },
      include: { socialAccount: { select: { status: true, tokenStatus: true, isMock: true, accessTokenEncrypted: true } } },
      take: opts.limit ?? 50,
      orderBy: { updatedAt: "asc" },
    });
    let requeued = 0;
    let needsPerson = 0;
    for (const p of failed) {
      const err = (p.lastError ?? "").toLowerCase();
      const unsafe = err.includes("may or may not have been published") || err.includes("access token") || err.includes("reconnect");
      const accountOk = p.socialAccount.status === "CONNECTED" && p.socialAccount.tokenStatus !== "EXPIRED" && (p.socialAccount.isMock || Boolean(p.socialAccount.accessTokenEncrypted));
      // attempts === MAX_ATTEMPTS means the automatic retries for temporary errors were used up; one extra try is allowed.
      if (unsafe || !accountOk || p.attempts !== MAX_ATTEMPTS) {
        needsPerson++;
        continue;
      }
      const res = await this.prisma.postPublication.updateMany({
        where: { id: p.id, status: "FAILED", attempts: MAX_ATTEMPTS },
        data: { status: "PENDING", nextAttemptAt: now, lockedAt: null },
      });
      if (res.count === 0) continue;
      requeued++;
      await this.logRun(p.organizationId, "post.publish_requeued", "RUNNING", `Retrying a failed publication once more (last error: ${p.lastError ?? "unknown"})`, { publicationId: p.id, postId: p.postId }, now.getTime(), "publishing-retry");
      await this.refreshPostStatus(p.postId);
    }
    return { requeued, needsPerson };
  }

  /** One scheduler tick: recover abandoned rows, then publish everything due. */
  async runOnce(opts: { limit?: number; organizationId?: string } = {}): Promise<RunSummary> {
    const summary: RunSummary = { claimed: 0, published: 0, retrying: 0, failed: 0, recovered: await this.recoverStaleLocks() };
    const now = this.now();
    const due = await this.prisma.postPublication.findMany({
      where: {
        status: "PENDING",
        scheduledAt: { lte: now },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        ...(opts.organizationId ? { organizationId: opts.organizationId } : {}),
      },
      orderBy: { scheduledAt: "asc" },
      take: opts.limit ?? 25,
      select: { id: true },
    });
    for (const { id } of due) {
      const outcome = await this.processPublication(id);
      if (outcome === "skipped") continue;
      summary.claimed++;
      summary[outcome === "published" ? "published" : outcome === "retrying" ? "retrying" : "failed"]++;
    }
    if (summary.claimed > 0 || summary.recovered > 0) {
      this.log(`publisher: claimed=${summary.claimed} published=${summary.published} retrying=${summary.retrying} failed=${summary.failed} recovered=${summary.recovered}`);
    }
    return summary;
  }

  /**
   * Claims and publishes one publication. Returns "skipped" if another worker
   * holds it or it is no longer pending.
   */
  async processPublication(id: string): Promise<PublicationOutcome> {
    const claimedAt = this.now();
    const claim = await this.prisma.postPublication.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "PUBLISHING", lockedAt: claimedAt, attempts: { increment: 1 } },
    });
    if (claim.count !== 1) return "skipped";

    const pub = await this.prisma.postPublication.findUniqueOrThrow({
      where: { id },
      include: { post: true, socialAccount: true },
    });
    await this.prisma.post.updateMany({ where: { id: pub.postId, status: { in: ["SCHEDULED", "FAILED"] } }, data: { status: "PUBLISHING" } });

    const started = Date.now();
    const account = pub.socialAccount;
    const post = pub.post;

    try {
      if (account.status === "DISCONNECTED") throw new AccountUnusableError(`${account.name} is disconnected. Reconnect it, then retry.`);
      if (account.tokenExpiresAt && account.tokenExpiresAt <= claimedAt) {
        throw new AccountUnusableError(`The access token for ${account.name} has expired. Reconnect the account, then retry.`);
      }

      const simulated = account.isMock || !account.accessTokenEncrypted || this.cfg.mode === "mock";
      const publisher = simulated ? this.mock : this.livePublisher();
      const result = await publisher.publish({
        platform: account.platform,
        externalId: account.externalId,
        accessToken: simulated ? "simulated" : decryptSecret(account.accessTokenEncrypted!),
        contentType: post.contentType as PublishContentType,
        caption: composeCaption(post, account.platform),
        mediaUrls: post.mediaUrls,
        existingContainerId: pub.mediaContainerId,
        onContainerCreated: async (containerId) => {
          await this.prisma.postPublication.update({ where: { id }, data: { mediaContainerId: containerId } });
        },
      });

      await this.prisma.postPublication.update({
        where: { id },
        data: {
          status: "PUBLISHED",
          publishedAt: this.now(),
          externalPostId: result.externalPostId,
          permalink: result.permalink,
          lastError: null,
          lockedAt: null,
          nextAttemptAt: null,
          isMock: simulated,
        },
      });
      await this.logRun(pub.organizationId, "post.published", "SUCCESS", `Published "${post.title}" to ${account.name}${simulated ? " (simulated)" : ""}`, {
        postId: post.id,
        publicationId: id,
        socialAccountId: account.id,
        externalPostId: result.externalPostId,
        simulated,
      }, started);
      await this.refreshPostStatus(post.id);
      return "published";
    } catch (err) {
      const kind = err instanceof AccountUnusableError ? "fail" : classifyPublishError(err);
      const attempts = pub.attempts;
      const willRetry = kind === "retry" && attempts < MAX_ATTEMPTS;
      let message = errorMessage(err);
      if (kind === "unknown_outcome") {
        message = `${message}. The post may or may not have been published — check ${account.name} before retrying.`;
      }
      if (kind === "token") {
        await this.prisma.socialAccount.update({
          where: { id: account.id },
          data: { status: "EXPIRED", tokenStatus: "EXPIRED", lastError: message },
        });
        message = `Meta rejected the access token for ${account.name}: ${message}. Reconnect the account, then retry.`;
      }

      await this.prisma.postPublication.update({
        where: { id },
        data: willRetry
          ? { status: "PENDING", lastError: message, lockedAt: null, nextAttemptAt: new Date(this.now().getTime() + retryDelay(attempts)) }
          : { status: "FAILED", lastError: message, lockedAt: null, nextAttemptAt: null },
      });
      await this.logRun(
        pub.organizationId,
        willRetry ? "post.publish_retry_scheduled" : "post.publish_failed",
        willRetry ? "RUNNING" : "FAILED",
        `${willRetry ? "Retrying" : "Failed"} "${post.title}" on ${account.name}: ${message}`,
        { postId: post.id, publicationId: id, socialAccountId: account.id, attempts, kind },
        started,
      );
      await this.refreshPostStatus(post.id);
      return willRetry ? "retrying" : "failed";
    }
  }

  /** Rows stuck in PUBLISHING (crashed worker): the outcome is unknown, so they fail instead of retrying. */
  async recoverStaleLocks(): Promise<number> {
    const cutoff = new Date(this.now().getTime() - STALE_LOCK_MS);
    const stale = await this.prisma.postPublication.findMany({
      where: { status: "PUBLISHING", OR: [{ lockedAt: { lt: cutoff } }, { lockedAt: null, updatedAt: { lt: cutoff } }] },
      select: { id: true, postId: true },
    });
    for (const s of stale) {
      const r = await this.prisma.postPublication.updateMany({
        where: { id: s.id, status: "PUBLISHING" },
        data: {
          status: "FAILED",
          lockedAt: null,
          lastError: "Publishing was interrupted. The post may or may not have been published — check the account before retrying.",
        },
      });
      if (r.count === 1) await this.refreshPostStatus(s.postId);
    }
    return stale.length;
  }

  /** Derives the post's status from its publications. */
  async refreshPostStatus(postId: string): Promise<void> {
    await refreshPostStatus(this.prisma, postId);
  }

  private async logRun(
    organizationId: string,
    event: string,
    status: "SUCCESS" | "FAILED" | "RUNNING",
    message: string,
    payload: Prisma.InputJsonValue,
    started: number,
    workflowKey = "content-publishing",
  ) {
    try {
      const workflow = await this.prisma.automationWorkflow.findUnique({
        where: { organizationId_key: { organizationId, key: workflowKey } },
        select: { id: true },
      });
      await this.prisma.automationLog.create({
        data: { organizationId, workflowId: workflow?.id ?? null, event, status, message: message.slice(0, 1000), payload, durationMs: Date.now() - started },
      });
      if (workflow) {
        await this.prisma.automationWorkflow.update({
          where: { id: workflow.id },
          data: { lastRunAt: this.now(), lastStatus: status === "RUNNING" ? "SUCCESS" : status },
        });
      }
    } catch (err) {
      this.log(`publisher: could not write automation log: ${errorMessage(err)}`);
    }
  }
}

class AccountUnusableError extends Error {}

export async function refreshPostStatus(prisma: PrismaClient | Prisma.TransactionClient, postId: string): Promise<void> {
  const pubs = await prisma.postPublication.findMany({ where: { postId, status: { not: "CANCELLED" } }, select: { status: true } });
  if (pubs.length === 0) return;
  const s = pubs.map((p) => p.status);
  const next = s.every((x) => x === "PUBLISHED")
    ? "PUBLISHED"
    : s.includes("PUBLISHING")
      ? "PUBLISHING"
      : s.includes("PENDING")
        ? "SCHEDULED"
        : "FAILED";
  await prisma.post.updateMany({
    where: { id: postId, status: { in: ["SCHEDULED", "PUBLISHING", "FAILED", "PUBLISHED"] } },
    data: { status: next },
  });
}
