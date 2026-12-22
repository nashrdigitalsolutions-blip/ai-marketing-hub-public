import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

/** Monorepo root = nearest ancestor of the working directory with a workspaces package.json. */
function findRepoRoot(start = process.cwd()): string {
  let dir = start;
  for (let i = 0; i < 5; i++) {
    const pkg = path.join(dir, "package.json");
    if (fs.existsSync(pkg) && JSON.parse(fs.readFileSync(pkg, "utf8")).workspaces) return dir;
    dir = path.dirname(dir);
  }
  return path.resolve(start, "../..");
}
const repoRoot = findRepoRoot();

// Environment variables come from the single root .env, loaded by the npm
// scripts through dotenv-cli (see package.json) so dev, build and start agree.

const isDev = process.env.NODE_ENV !== "production";
// Vercel preview deployments inject the Vercel toolbar from vercel.live.
const vercelLive = process.env.VERCEL_ENV === "preview" ? " https://vercel.live" : "";

/**
 * Content Security Policy. Next.js needs inline scripts for hydration, so
 * script-src keeps 'unsafe-inline'; everything else is locked to our origin.
 * Images may be any HTTPS URL (brand logos and post media are user-supplied
 * links, Meta serves avatars from its CDN).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${vercelLive}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}${vercelLive}`,
  vercelLive ? `frame-src${vercelLive}` : "frame-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Browsers ignore HSTS on plain-HTTP localhost, so this only takes effect behind HTTPS.
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@aimh/shared", "@aimh/ai", "@aimh/database", "@aimh/meta", "@aimh/inbox", "@aimh/crm", "@aimh/publisher", "@aimh/analytics"],
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  outputFileTracingRoot: repoRoot,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // API responses are user-specific: never cache them in shared caches.
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
