import "server-only";
import type { NextRequest } from "next/server";
import { safeEqual } from "@aimh/shared/server";
import { errors } from "./errors";

/**
 * n8n (and other schedulers) call /api/v1/automation/* with
 * "Authorization: Bearer <AUTOMATION_API_KEY>". The key only runs the
 * platform's own workflows; it can't read customer conversations, tokens or
 * user accounts, and no database credentials or Meta tokens ever go to n8n.
 */
export function authorizeAutomation(req: NextRequest) {
  const key = process.env.AUTOMATION_API_KEY ?? "";
  if (key.length < 24 || key === "replace-with-long-random-string") {
    throw errors.serviceUnavailable("AUTOMATION_API_KEY is not configured (min. 24 random characters)");
  }
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : (req.headers.get("x-api-key") ?? "");
  if (!token || !safeEqual(token, key)) throw errors.unauthorized("Invalid automation API key");
}
