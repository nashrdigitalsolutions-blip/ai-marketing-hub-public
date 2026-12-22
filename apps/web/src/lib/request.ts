import "server-only";
import { headers } from "next/headers";

export interface RequestMeta {
  ip: string;
  userAgent: string | null;
}

export function metaFromHeaders(h: Headers): RequestMeta {
  // Prefer headers that the edge in front of us overwrites (Cloudflare Tunnel,
  // Vercel, nginx with real_ip) over the client-controllable X-Forwarded-For.
  const forwarded = h.get("x-forwarded-for");
  const ip = (h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? forwarded?.split(",")[0] ?? "unknown").trim().slice(0, 64);
  return { ip, userAgent: h.get("user-agent")?.slice(0, 300) ?? null };
}

export async function currentRequestMeta(): Promise<RequestMeta> {
  return metaFromHeaders(await headers());
}
