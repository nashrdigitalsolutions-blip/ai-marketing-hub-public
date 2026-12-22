export type MetaPlatform = "INSTAGRAM" | "FACEBOOK";
export type MetaMode = "mock" | "live";

/** A Facebook Page or Instagram professional account the user granted access to. */
export interface MetaConnectedAsset {
  platform: MetaPlatform;
  externalId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  followers: number;
  /** Page access token (Instagram accounts use their linked Page's token). Server-side only. */
  accessToken: string;
  /** null = the token does not expire (long-lived Page tokens). */
  tokenExpiresAt: Date | null;
  scopes: string[];
  /** For Instagram accounts: the linked Facebook Page id. */
  parentExternalId: string | null;
}

export interface TokenInspection {
  isValid: boolean;
  expiresAt: Date | null;
  scopes: string[];
  error?: string;
}

export interface MetaConfig {
  mode: MetaMode;
  appId: string;
  appSecret: string;
  graphVersion: string;
  redirectUri: string;
  webhookVerifyToken: string;
}
