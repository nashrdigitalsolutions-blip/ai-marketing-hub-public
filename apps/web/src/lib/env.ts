import "server-only";

/** Server-side configuration. Never import this from client components. */
export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProd: process.env.NODE_ENV === "production",
  appUrl: process.env.APP_URL ?? "http://localhost:3000",
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS) || 168,
  allowRegistration: (process.env.ALLOW_REGISTRATION ?? "true").toLowerCase() !== "false",
  metaMode: (process.env.META_MODE ?? "mock").toLowerCase() === "live" ? ("live" as const) : ("mock" as const),
  rateLimitApiPerMinute: Number(process.env.RATE_LIMIT_API_PER_MINUTE) || 120,
  rateLimitLoginPerMinute: Number(process.env.RATE_LIMIT_LOGIN_PER_MINUTE) || 10,
};
