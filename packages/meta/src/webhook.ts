import type { InboxChannel } from "./messaging";

/** One customer message or comment, normalised from a Meta webhook delivery. */
export interface InboundEvent {
  platform: "FACEBOOK" | "INSTAGRAM";
  channel: InboxChannel;
  /** The Page id (Messenger, Facebook comments) or Instagram account id. */
  accountExternalId: string;
  /** Customer id: PSID / IGSID for DMs, the commenter's id for comments. */
  senderId: string;
  senderName: string | null;
  senderUsername: string | null;
  /** Conversation key: the customer for DMs, the top-level comment for comments. */
  threadId: string;
  /** Message id (mid) or comment id — used to drop duplicate deliveries. */
  externalMessageId: string;
  text: string;
  timestamp: Date;
  /** Comments: the post or media that was commented on. */
  postId: string | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function toDate(v: unknown): Date {
  if (typeof v === "number") return new Date(v < 1e12 ? v * 1000 : v);
  if (typeof v === "string") {
    const d = new Date(/^\d+$/.test(v) ? Number(v) * (v.length <= 10 ? 1000 : 1) : v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function messageText(message: Obj): string {
  const text = str(message.text);
  if (text) return text.slice(0, 4000);
  const attachments = arr(message.attachments);
  if (attachments.length) {
    const kinds = attachments.map((a) => (isObj(a) ? (str(a.type) ?? "file") : "file"));
    return `[${kinds.join(", ")} attachment]`;
  }
  return "";
}

/**
 * Extracts customer DMs and new comments from a verified webhook payload
 * (`object: "page"` or `object: "instagram"`). Echoes of the brand's own
 * messages, edits, deletions, reactions and read receipts are ignored.
 */
export function parseWebhookPayload(payload: unknown): InboundEvent[] {
  if (!isObj(payload)) return [];
  const object = payload.object;
  if (object !== "page" && object !== "instagram") return [];
  const platform = object === "page" ? "FACEBOOK" : "INSTAGRAM";
  const events: InboundEvent[] = [];

  for (const entry of arr(payload.entry)) {
    if (!isObj(entry)) continue;
    const accountId = str(entry.id);
    if (!accountId) continue;

    for (const m of arr(entry.messaging)) {
      if (!isObj(m) || !isObj(m.message) || !isObj(m.sender)) continue;
      const message = m.message;
      if (message.is_echo === true || message.is_deleted === true) continue;
      const senderId = str(m.sender.id);
      const mid = str(message.mid);
      if (!senderId || !mid || senderId === accountId) continue;
      const text = messageText(message);
      if (!text) continue;
      events.push({
        platform,
        channel: platform === "FACEBOOK" ? "MESSENGER" : "INSTAGRAM_DM",
        accountExternalId: accountId,
        senderId,
        senderName: null,
        senderUsername: null,
        threadId: senderId,
        externalMessageId: mid,
        text,
        timestamp: toDate(m.timestamp),
        postId: null,
      });
    }

    for (const change of arr(entry.changes)) {
      if (!isObj(change) || !isObj(change.value)) continue;
      const v = change.value;

      if (platform === "FACEBOOK" && change.field === "feed" && v.item === "comment" && v.verb === "add") {
        const from = isObj(v.from) ? v.from : {};
        const senderId = str(from.id);
        const commentId = str(v.comment_id);
        const text = str(v.message);
        if (!senderId || !commentId || !text || senderId === accountId) continue;
        const postId = str(v.post_id);
        const parent = str(v.parent_id);
        events.push({
          platform,
          channel: "FACEBOOK_COMMENT",
          accountExternalId: accountId,
          senderId,
          senderName: str(from.name),
          senderUsername: null,
          // A reply in an existing thread belongs to that thread; replies to the post start one.
          threadId: parent && parent !== postId ? parent : commentId,
          externalMessageId: commentId,
          text: text.slice(0, 4000),
          timestamp: toDate(v.created_time),
          postId,
        });
      }

      if (platform === "INSTAGRAM" && change.field === "comments") {
        const from = isObj(v.from) ? v.from : {};
        const senderId = str(from.id);
        const commentId = str(v.id);
        const text = str(v.text);
        if (!senderId || !commentId || !text || senderId === accountId) continue;
        events.push({
          platform,
          channel: "INSTAGRAM_COMMENT",
          accountExternalId: accountId,
          senderId,
          senderName: null,
          senderUsername: str(from.username),
          threadId: str(v.parent_id) ?? commentId,
          externalMessageId: commentId,
          text: text.slice(0, 4000),
          timestamp: new Date(),
          postId: isObj(v.media) ? str(v.media.id) : null,
        });
      }
    }
  }
  return events;
}
