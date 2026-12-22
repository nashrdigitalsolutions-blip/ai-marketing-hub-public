import { after, NextResponse, type NextRequest } from "next/server";
import { metaConfigFromEnv, parseWebhookPayload } from "@aimh/meta";
import { safeEqual, verifyHmacSha256Signature } from "@aimh/shared/server";
import { inboxEngine } from "@/lib/services/inbox";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 1_000_000;

/** Meta's subscription handshake: echo hub.challenge only when the verify token matches. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const cfg = metaConfigFromEnv();
  const token = q.get("hub.verify_token") ?? "";
  const ok =
    q.get("hub.mode") === "subscribe" &&
    cfg.webhookVerifyToken.length >= 8 &&
    !cfg.webhookVerifyToken.startsWith("replace-with") &&
    safeEqual(token, cfg.webhookVerifyToken);
  if (!ok) return new NextResponse("Forbidden", { status: 403 });
  return new NextResponse(q.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
}

/**
 * Event delivery. The X-Hub-Signature-256 header is verified against the raw
 * body with the app secret before anything is parsed; unsigned or forged
 * requests are rejected. Customer DMs and comments are stored at once (Meta
 * expects a fast 200) and the support agent runs right after the response.
 * Anything not finished there is picked up by the worker / cron tick.
 */
export async function POST(req: NextRequest) {
  const cfg = metaConfigFromEnv();
  if (!cfg.appSecret) return NextResponse.json({ error: "Webhooks require META_APP_SECRET" }, { status: 503 });
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  if (!verifyHmacSha256Signature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const events = parseWebhookPayload(payload);
  const engine = inboxEngine();
  const created: string[] = [];
  let duplicates = 0;
  let unknown = 0;
  for (const event of events) {
    try {
      const r = await engine.ingest(event);
      if (r.status === "created") created.push(r.messageId!);
      else if (r.status === "duplicate") duplicates++;
      else unknown++;
    } catch (err) {
      // Log and continue: one bad event must not make Meta re-deliver the batch.
      console.error(`[meta] could not store webhook event ${event.externalMessageId}:`, err instanceof Error ? err.message : err);
    }
  }
  if (created.length) {
    after(async () => {
      for (const id of created) {
        try {
          await engine.runAgent(id);
        } catch (err) {
          console.error(`[inbox] support agent failed for ${id}:`, err instanceof Error ? err.message : err);
        }
      }
    });
  }
  return NextResponse.json({ received: true, stored: created.length, duplicates, unknownAccounts: unknown });
}
