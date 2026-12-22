import { createHash } from "node:crypto";
import { MetaApiError, MetaUnknownOutcomeError, type MetaGraphClient } from "./graph";
import type { MetaPlatform } from "./types";

export type PublishContentType = "POST" | "REEL" | "CAROUSEL" | "STORY";

export interface PublishRequest {
  platform: MetaPlatform;
  /** Facebook Page id, or Instagram professional account id. */
  externalId: string;
  accessToken: string;
  contentType: PublishContentType;
  /** Final text including hashtags. */
  caption: string;
  mediaUrls: string[];
  /** Instagram container created by an earlier attempt (reused instead of creating another). */
  existingContainerId?: string | null;
  /** Called as soon as an Instagram container exists, so a retry can reuse it. */
  onContainerCreated?: (containerId: string) => Promise<void> | void;
}

export interface PublishResult {
  externalPostId: string;
  permalink: string | null;
}

/** A problem with the content itself: retrying will not help. */
export class PublishValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishValidationError";
  }
}

const VIDEO_RE = /\.(mp4|mov|m4v)(\?|#|$)/i;
export const isVideoUrl = (url: string) => VIDEO_RE.test(url);

/**
 * Checks content against what the Graph API can publish. Returns problems in
 * plain language (empty = publishable).
 */
export function publishProblems(platform: MetaPlatform, contentType: PublishContentType, mediaUrls: string[], caption: string): string[] {
  const problems: string[] = [];
  const videos = mediaUrls.filter(isVideoUrl);
  if (platform === "INSTAGRAM") {
    if (mediaUrls.length === 0) problems.push("Instagram needs at least one image or video URL");
    if (caption.length > 2200) problems.push("Instagram captions are limited to 2,200 characters");
    if ((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 30) problems.push("Instagram allows at most 30 hashtags");
    if (contentType === "REEL" && videos.length !== 1) problems.push("A Reel needs exactly one video (.mp4 or .mov)");
    if (contentType === "CAROUSEL" && (mediaUrls.length < 2 || mediaUrls.length > 10)) problems.push("A carousel needs 2 to 10 media items");
    if (contentType === "STORY" && mediaUrls.length !== 1) problems.push("A Story needs exactly one image or video");
  } else {
    if (contentType === "STORY") problems.push("Facebook Page Stories can't be published through the API; publish it as a feed post or to Instagram");
    if (contentType === "REEL" && videos.length !== 1) problems.push("A Facebook video post needs exactly one video (.mp4 or .mov)");
    if (videos.length > 0 && mediaUrls.length > 1) problems.push("Facebook can't mix a video with other media in one post");
    if (!caption.trim() && mediaUrls.length === 0) problems.push("A Facebook post needs text or media");
  }
  return problems;
}

export interface MetaPublisher {
  publish(req: PublishRequest): Promise<PublishResult>;
}

export interface GraphPublisherOptions {
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for an Instagram container to finish processing. */
  containerWaitMs?: number;
  pollIntervalMs?: number;
}

/** Publishes through the official Graph API (Pages API + Instagram Content Publishing API). */
export class GraphPublisher implements MetaPublisher {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly containerWaitMs: number;
  private readonly pollIntervalMs: number;

  constructor(
    private readonly client: MetaGraphClient,
    opts: GraphPublisherOptions = {},
  ) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.containerWaitMs = opts.containerWaitMs ?? 90_000;
    this.pollIntervalMs = opts.pollIntervalMs ?? 3_000;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const problems = publishProblems(req.platform, req.contentType, req.mediaUrls, req.caption);
    if (problems.length > 0) throw new PublishValidationError(problems.join("; "));
    return req.platform === "FACEBOOK" ? this.publishFacebook(req) : this.publishInstagram(req);
  }

  private async publishFacebook(req: PublishRequest): Promise<PublishResult> {
    const { externalId: page, accessToken: token, caption, mediaUrls } = req;
    let postId: string;

    if (mediaUrls.length === 1 && isVideoUrl(mediaUrls[0]!)) {
      const r = await this.client.graphPost<{ id: string }>(`/${page}/videos`, token, { file_url: mediaUrls[0]!, description: caption });
      return { externalPostId: r.id, permalink: `https://www.facebook.com/${page}/videos/${r.id}` };
    } else if (mediaUrls.length === 1) {
      const r = await this.client.graphPost<{ id: string; post_id?: string }>(`/${page}/photos`, token, { url: mediaUrls[0]!, message: caption });
      postId = r.post_id ?? r.id;
    } else if (mediaUrls.length > 1) {
      // Upload unpublished photos, then attach them to one feed post.
      const ids: string[] = [];
      for (const url of mediaUrls) {
        const r = await this.client.graphPost<{ id: string }>(`/${page}/photos`, token, { url, published: "false" });
        ids.push(r.id);
      }
      const params: Record<string, string> = { message: caption };
      ids.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
      postId = (await this.client.graphPost<{ id: string }>(`/${page}/feed`, token, params)).id;
    } else {
      postId = (await this.client.graphPost<{ id: string }>(`/${page}/feed`, token, { message: caption })).id;
    }

    return { externalPostId: postId, permalink: await this.permalink(postId, token, "permalink_url") };
  }

  private async publishInstagram(req: PublishRequest): Promise<PublishResult> {
    const { externalId: igUser, accessToken: token, caption, mediaUrls, contentType } = req;
    let containerId = req.existingContainerId ?? null;

    if (!containerId) {
      const mediaParams = (url: string): Record<string, string> =>
        isVideoUrl(url) ? { media_type: "VIDEO", video_url: url } : { image_url: url };
      let params: Record<string, string>;

      if (contentType === "STORY") {
        const url = mediaUrls[0]!;
        params = isVideoUrl(url) ? { media_type: "STORIES", video_url: url } : { media_type: "STORIES", image_url: url };
      } else if (contentType === "REEL" || (mediaUrls.length === 1 && isVideoUrl(mediaUrls[0]!))) {
        params = { media_type: "REELS", video_url: mediaUrls.find(isVideoUrl)!, caption };
      } else if (mediaUrls.length > 1) {
        const children: string[] = [];
        for (const url of mediaUrls) {
          const child = await this.client.graphPost<{ id: string }>(`/${igUser}/media`, token, { ...mediaParams(url), is_carousel_item: "true" });
          children.push(child.id);
        }
        for (const child of children) await this.waitForContainer(child, token);
        params = { media_type: "CAROUSEL", children: children.join(","), caption };
      } else {
        params = { image_url: mediaUrls[0]!, caption };
      }

      containerId = (await this.client.graphPost<{ id: string }>(`/${igUser}/media`, token, params)).id;
      await req.onContainerCreated?.(containerId);
    }

    await this.waitForContainer(containerId, token);
    const published = await this.client.graphPost<{ id: string }>(`/${igUser}/media_publish`, token, { creation_id: containerId });
    return { externalPostId: published.id, permalink: await this.permalink(published.id, token, "permalink") };
  }

  /** Instagram processes media asynchronously; publish only once the container is FINISHED. */
  private async waitForContainer(containerId: string, token: string): Promise<void> {
    const deadline = Date.now() + this.containerWaitMs;
    for (;;) {
      const r = await this.client.graphGet<{ status_code?: string; status?: string }>(`/${containerId}`, token, { fields: "status_code,status" });
      if (!r.status_code || r.status_code === "FINISHED" || r.status_code === "PUBLISHED") return;
      if (r.status_code === "ERROR" || r.status_code === "EXPIRED") {
        throw new PublishValidationError(`Instagram could not process the media (${r.status ?? r.status_code}). Check that the media URL is public and in a supported format.`);
      }
      if (Date.now() >= deadline) {
        // Retrying later reuses the same container.
        throw new MetaApiError("Instagram is still processing the media; will retry", 503, 2);
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  private async permalink(id: string, token: string, field: string): Promise<string | null> {
    try {
      const r = await this.client.graphGet<Record<string, string>>(`/${id}`, token, { fields: field });
      return r[field] ?? null;
    } catch {
      return null; // published fine; the link is a nice-to-have
    }
  }
}

/** Marker in a caption that makes the mock publisher fail (to try retries). */
export const MOCK_FAILURE_MARKER = "[simulate-failure]";

/**
 * Simulated publisher for META_MODE=mock and seeded accounts: nothing is sent
 * to Meta. A caption containing "[simulate-failure]" fails with a transient
 * error so the retry flow can be exercised.
 */
export class MockPublisher implements MetaPublisher {
  async publish(req: PublishRequest): Promise<PublishResult> {
    if (req.caption.includes(MOCK_FAILURE_MARKER)) {
      throw new MetaApiError("(Simulated) Temporary Meta error — the post was not published", 500, 2);
    }
    const id = createHash("sha256").update(`${req.externalId}|${req.caption}|${Date.now()}|${Math.random()}`).digest("hex").slice(0, 16);
    return { externalPostId: `mock_post_${id}`, permalink: null };
  }
}

/** How a publish failure should be handled by the scheduler. */
export type FailureKind = "retry" | "fail" | "token" | "unknown_outcome";

export function classifyPublishError(err: unknown): FailureKind {
  if (err instanceof MetaUnknownOutcomeError) return "unknown_outcome";
  if (err instanceof PublishValidationError) return "fail";
  if (err instanceof MetaApiError) {
    if (err.isTokenError) return "token";
    return err.isTransient ? "retry" : "fail";
  }
  // Non-Meta errors (e.g. a network error on a GET) are treated as temporary.
  return "retry";
}
