import { createHmac } from "node:crypto";
import { META_LOGIN_SCOPES } from "./scopes";
import type { MetaConnectedAsset, TokenInspection } from "./types";

/** An error returned by the Graph API. Messages never include access tokens. */
export class MetaApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
    public subcode?: number,
    public fbtraceId?: string,
  ) {
    super(message);
    this.name = "MetaApiError";
  }

  /** The token is invalid, expired or revoked: the account must be reconnected. */
  get isTokenError(): boolean {
    return this.code === 190 || this.code === 102 || this.subcode === 463 || this.subcode === 467;
  }

  get isRateLimit(): boolean {
    return [4, 17, 32, 613].includes(this.code ?? -1) || this.status === 429;
  }

  get isTransient(): boolean {
    return this.isRateLimit || this.status >= 500 || this.code === 1 || this.code === 2;
  }
}

/**
 * A write request whose result we never received (timeout / connection lost).
 * The post may or may not exist on Meta, so it must not be retried blindly.
 */
export class MetaUnknownOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MetaUnknownOutcomeError";
  }
}

export interface MetaGraphClientOptions {
  appId: string;
  appSecret: string;
  graphVersion: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  /** Override for tests; defaults to exponential backoff (400ms, 1.6s...). */
  sleep?: (ms: number) => Promise<void>;
}

interface GraphPage {
  id: string;
  name: string;
  username?: string;
  access_token?: string;
  followers_count?: number;
  fan_count?: number;
  picture?: { data?: { url?: string } };
  instagram_business_account?: {
    id: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
    followers_count?: number;
  };
}

const PAGE_FIELDS =
  "id,name,username,access_token,followers_count,fan_count,picture{url}," +
  "instagram_business_account{id,username,name,profile_picture_url,followers_count}";

const MAX_PAGES_OF_RESULTS = 5;

/**
 * Minimal client for the official Meta Graph API: Facebook Login (OAuth code
 * flow), long-lived tokens, Page + Instagram account discovery and token
 * inspection. Every user-token call carries `appsecret_proof`.
 */
/** Page webhook fields the inbox and comment automation consume. */
export const PAGE_WEBHOOK_FIELDS = ["messages", "messaging_postbacks", "feed"] as const;

export class MetaGraphClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: MetaGraphClientOptions) {
    if (!opts.appId || !opts.appSecret) {
      throw new Error("META_APP_ID and META_APP_SECRET are required for live Meta mode.");
    }
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private get base() {
    return `https://graph.facebook.com/${this.opts.graphVersion}`;
  }

  /** URL of Meta's consent dialog. The user picks which Pages / Instagram accounts to grant. */
  buildAuthorizationUrl(state: string, scopes: readonly string[] = META_LOGIN_SCOPES): string {
    const url = new URL(`https://www.facebook.com/${this.opts.graphVersion}/dialog/oauth`);
    url.searchParams.set("client_id", this.opts.appId);
    url.searchParams.set("redirect_uri", this.opts.redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", scopes.join(","));
    return url.toString();
  }

  /** Exchanges the OAuth code for a short-lived user token, then upgrades it to a long-lived one (~60 days). */
  async exchangeCodeForLongLivedToken(code: string): Promise<{ accessToken: string; expiresAt: Date | null }> {
    const short = await this.request<{ access_token: string }>("/oauth/access_token", {
      client_id: this.opts.appId,
      client_secret: this.opts.appSecret,
      redirect_uri: this.opts.redirectUri,
      code,
    });
    const long = await this.request<{ access_token: string; expires_in?: number }>("/oauth/access_token", {
      grant_type: "fb_exchange_token",
      client_id: this.opts.appId,
      client_secret: this.opts.appSecret,
      fb_exchange_token: short.access_token,
    });
    return {
      accessToken: long.access_token,
      expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
    };
  }

  /** Permissions the user actually granted (they can untick some in the dialog). */
  async getGrantedScopes(userToken: string): Promise<string[]> {
    const res = await this.request<{ data: { permission: string; status: string }[] }>(
      "/me/permissions",
      this.withProof(userToken),
    );
    return res.data.filter((p) => p.status === "granted").map((p) => p.permission);
  }

  /**
   * Lists every Facebook Page the user granted, plus the Instagram professional
   * account linked to each Page. Page tokens derived from a long-lived user
   * token do not expire.
   */
  async listConnectableAssets(userToken: string, grantedScopes: string[]): Promise<MetaConnectedAsset[]> {
    const pages: GraphPage[] = [];
    let next: string | undefined;
    let params: Record<string, string> = { ...this.withProof(userToken), fields: PAGE_FIELDS, limit: "100" };
    for (let i = 0; i < MAX_PAGES_OF_RESULTS; i++) {
      const res = next
        ? await this.requestUrl<{ data: GraphPage[]; paging?: { next?: string } }>(next)
        : await this.request<{ data: GraphPage[]; paging?: { next?: string } }>("/me/accounts", params);
      pages.push(...res.data);
      next = res.paging?.next;
      if (!next) break;
      params = {};
    }

    const pageScopes = grantedScopes.filter((s) => s.startsWith("pages_") || s === "business_management");
    const igScopes = grantedScopes.filter((s) => s.startsWith("instagram_"));
    const assets: MetaConnectedAsset[] = [];
    for (const page of pages) {
      if (!page.access_token) continue; // the user did not grant this Page
      assets.push({
        platform: "FACEBOOK",
        externalId: page.id,
        name: page.name,
        username: page.username ?? null,
        avatarUrl: page.picture?.data?.url ?? null,
        followers: page.followers_count ?? page.fan_count ?? 0,
        accessToken: page.access_token,
        tokenExpiresAt: null,
        scopes: pageScopes,
        parentExternalId: null,
      });
      const ig = page.instagram_business_account;
      if (ig && igScopes.length > 0) {
        assets.push({
          platform: "INSTAGRAM",
          externalId: ig.id,
          name: ig.username ? `@${ig.username}` : (ig.name ?? page.name),
          username: ig.username ?? null,
          avatarUrl: ig.profile_picture_url ?? null,
          followers: ig.followers_count ?? 0,
          accessToken: page.access_token,
          tokenExpiresAt: null,
          scopes: igScopes,
          parentExternalId: page.id,
        });
      }
    }
    return assets;
  }

  /** Checks a token with /debug_token using the app token. Invalid tokens are reported, not thrown. */
  async inspectToken(token: string): Promise<TokenInspection> {
    const res = await this.request<{
      data: { is_valid: boolean; expires_at?: number; scopes?: string[]; error?: { message?: string } };
    }>("/debug_token", { input_token: token, access_token: `${this.opts.appId}|${this.opts.appSecret}` });
    const d = res.data;
    return {
      isValid: Boolean(d.is_valid),
      expiresAt: d.expires_at ? new Date(d.expires_at * 1000) : null,
      scopes: d.scopes ?? [],
      error: d.is_valid ? undefined : (d.error?.message ?? "Token is no longer valid"),
    };
  }

  /** GET a Graph path with a Page/user token (retries transient failures). */
  graphGet<T>(path: string, accessToken: string, params: Record<string, string> = {}): Promise<T> {
    return this.request<T>(path, { ...params, ...this.withProof(accessToken) });
  }

  /**
   * POST to a Graph path. Never retried automatically: a write that timed out
   * may have succeeded, so it throws MetaUnknownOutcomeError instead.
   */
  graphPost<T>(path: string, accessToken: string, params: Record<string, string> = {}): Promise<T> {
    const body = new URLSearchParams({ ...params, ...this.withProof(accessToken) });
    return this.once<T>(this.base + path, body);
  }

  /**
   * Subscribes this app to a Page's webhook events. Without it Meta sends no
   * messages or comments for the Page (or its linked Instagram account).
   * Subscribing again is harmless.
   */
  async subscribePage(pageId: string, pageAccessToken: string): Promise<void> {
    await this.graphPost<{ success?: boolean }>(`/${encodeURIComponent(pageId)}/subscribed_apps`, pageAccessToken, {
      subscribed_fields: PAGE_WEBHOOK_FIELDS.join(","),
    });
  }

  private withProof(accessToken: string): Record<string, string> {
    const proof = createHmac("sha256", this.opts.appSecret).update(accessToken).digest("hex");
    return { access_token: accessToken, appsecret_proof: proof };
  }

  private request<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return this.requestUrl<T>(url.toString());
  }

  /** GET with timeout and retries for transient failures (5xx, rate limits, network errors). */
  private async requestUrl<T>(url: string): Promise<T> {
    let attempt = 0;
    for (;;) {
      try {
        return await this.once<T>(url);
      } catch (err) {
        const transient = err instanceof MetaApiError ? err.isTransient : true;
        if (!transient || attempt >= this.maxRetries) throw err;
        await this.sleep(400 * 4 ** attempt);
        attempt++;
      }
    }
  }

  private async once<T>(url: string, form?: URLSearchParams): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: form ? "POST" : "GET",
        signal: controller.signal,
        headers: form
          ? { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }
          : { Accept: "application/json" },
        body: form,
      });
    } catch (err) {
      const reason = (err as Error).name === "AbortError" ? "timed out" : "network error";
      if (form) throw new MetaUnknownOutcomeError(`Meta Graph API request ${reason}`);
      throw new Error(`Meta Graph API request ${reason}`);
    } finally {
      clearTimeout(timer);
    }
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; code?: number; error_subcode?: number; fbtrace_id?: string };
    };
    if (!res.ok || body.error) {
      const e = body.error ?? {};
      throw new MetaApiError(e.message ?? `Meta Graph API error (${res.status})`, res.status, e.code, e.error_subcode, e.fbtrace_id);
    }
    return body as T;
  }
}
