export * from "./types";
export * from "./scopes";
export * from "./token-status";
export { MetaApiError, MetaGraphClient, MetaUnknownOutcomeError, type MetaGraphClientOptions } from "./graph";
export * from "./publish";
export { MockMetaClient, MOCK_TOKEN_DAYS } from "./mock";

import { MetaGraphClient } from "./graph";
import type { MetaConfig } from "./types";

export function metaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MetaConfig {
  const appUrl = env.APP_URL ?? "http://localhost:3000";
  return {
    mode: (env.META_MODE ?? "mock").toLowerCase() === "live" ? "live" : "mock",
    appId: env.META_APP_ID ?? "",
    appSecret: env.META_APP_SECRET ?? "",
    graphVersion: env.META_GRAPH_VERSION || "v21.0",
    redirectUri: env.META_OAUTH_REDIRECT_URI || `${appUrl.replace(/\/$/, "")}/api/v1/meta/oauth/callback`,
    webhookVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN ?? "",
  };
}

/** Problems that stop live mode from working, in plain language. Empty = ready. */
export function liveConfigProblems(cfg: MetaConfig): string[] {
  const problems: string[] = [];
  if (!cfg.appId) problems.push("META_APP_ID is not set");
  if (!cfg.appSecret) problems.push("META_APP_SECRET is not set");
  if (!/^v\d+\.\d+$/.test(cfg.graphVersion)) problems.push("META_GRAPH_VERSION must look like v21.0");
  if (!/^https?:\/\//.test(cfg.redirectUri)) problems.push("META_OAUTH_REDIRECT_URI must be an absolute URL");
  return problems;
}

export function createGraphClient(cfg: MetaConfig): MetaGraphClient {
  return new MetaGraphClient({
    appId: cfg.appId,
    appSecret: cfg.appSecret,
    graphVersion: cfg.graphVersion,
    redirectUri: cfg.redirectUri,
  });
}
export * from "./messaging";
export * from "./webhook";
export * from "./ads";

import { GraphAdsApi, MockAdsApi, type MetaAdsApi } from "./ads";

/** The Marketing API client for the configured mode. */
export function createAdsApi(cfg: MetaConfig): MetaAdsApi {
  return cfg.mode === "live" ? new GraphAdsApi(createGraphClient(cfg)) : new MockAdsApi();
}
