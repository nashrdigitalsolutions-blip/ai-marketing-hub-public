import { createHash } from "node:crypto";
import { MetaApiError, type MetaGraphClient } from "./graph";

export type InboxChannel = "INSTAGRAM_DM" | "MESSENGER" | "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT";

export interface SendReplyRequest {
  channel: InboxChannel;
  /** Facebook Page id, or the Instagram account id. */
  accountExternalId: string;
  /** For Instagram accounts: the Facebook Page they are linked to. */
  parentPageId: string | null;
  accessToken: string;
  /** DMs: the customer's page-scoped (PSID) or Instagram-scoped (IGSID) id. */
  recipientId: string;
  /** Comments: the id of the comment being answered. */
  commentId: string | null;
  text: string;
  /** Use Meta's HUMAN_AGENT tag (a human replying 24h–7d after the customer's last message). */
  humanAgentTag?: boolean;
}

export interface SendReplyResult {
  externalMessageId: string;
}

/** Hide or unhide a comment (Facebook `is_hidden`, Instagram `hide`). */
export interface ModerateCommentRequest {
  channel: "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT";
  commentId: string;
  accessToken: string;
  hidden: boolean;
}

/**
 * Meta's Private Replies: one private message in answer to a comment, within 7 days.
 * Sent only when a person clicks it, never in bulk or automatically.
 */
export interface PrivateReplyRequest {
  channel: "FACEBOOK_COMMENT" | "INSTAGRAM_COMMENT";
  commentId: string;
  /** The Facebook Page that owns (or is linked to) the account. */
  pageId: string;
  accessToken: string;
  text: string;
}

/** How long after a comment Meta still accepts a private reply. */
export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 3600_000;

export interface MetaMessenger {
  send(req: SendReplyRequest): Promise<SendReplyResult>;
  moderateComment(req: ModerateCommentRequest): Promise<void>;
  privateReply(req: PrivateReplyRequest): Promise<SendReplyResult>;
}

/** Maximum reply lengths accepted by each surface. */
export const REPLY_LIMITS: Record<InboxChannel, number> = {
  MESSENGER: 2000,
  INSTAGRAM_DM: 1000,
  FACEBOOK_COMMENT: 8000,
  INSTAGRAM_COMMENT: 2200,
};

export class ReplyValidationError extends Error {}

export function replyProblems(req: Pick<SendReplyRequest, "channel" | "text" | "commentId" | "recipientId">): string[] {
  const problems: string[] = [];
  const text = req.text.trim();
  if (!text) problems.push("The reply is empty");
  if (text.length > REPLY_LIMITS[req.channel]) problems.push(`Replies on this channel are limited to ${REPLY_LIMITS[req.channel]} characters`);
  if (req.channel.endsWith("COMMENT") && !req.commentId) problems.push("Missing the comment to reply to");
  if (!req.channel.endsWith("COMMENT") && !req.recipientId) problems.push("Missing the message recipient");
  return problems;
}

/**
 * Sends replies through the official Graph API:
 * - Messenger and Instagram DMs: the Send API on the Page (`/{page-id}/messages`),
 *   as a RESPONSE inside the 24h window or with the HUMAN_AGENT tag.
 * - Facebook comments: `/{comment-id}/comments`; Instagram comments: `/{comment-id}/replies`.
 * Nothing is ever sent to someone who has not messaged or commented first.
 */
export class GraphMessenger implements MetaMessenger {
  constructor(private readonly client: MetaGraphClient) {}

  async send(req: SendReplyRequest): Promise<SendReplyResult> {
    const problems = replyProblems(req);
    if (problems.length) throw new ReplyValidationError(problems.join("; "));
    const text = req.text.trim();

    if (req.channel === "FACEBOOK_COMMENT") {
      const r = await this.client.graphPost<{ id: string }>(`/${req.commentId}/comments`, req.accessToken, { message: text });
      return { externalMessageId: r.id };
    }
    if (req.channel === "INSTAGRAM_COMMENT") {
      const r = await this.client.graphPost<{ id: string }>(`/${req.commentId}/replies`, req.accessToken, { message: text });
      return { externalMessageId: r.id };
    }

    const page = req.channel === "INSTAGRAM_DM" ? (req.parentPageId ?? req.accountExternalId) : req.accountExternalId;
    const params: Record<string, string> = {
      recipient: JSON.stringify({ id: req.recipientId }),
      message: JSON.stringify({ text }),
      messaging_type: req.humanAgentTag ? "MESSAGE_TAG" : "RESPONSE",
    };
    if (req.humanAgentTag) params.tag = "HUMAN_AGENT";
    const r = await this.client.graphPost<{ message_id?: string; id?: string }>(`/${page}/messages`, req.accessToken, params);
    return { externalMessageId: r.message_id ?? r.id ?? "" };
  }

  async moderateComment(req: ModerateCommentRequest): Promise<void> {
    const field = req.channel === "FACEBOOK_COMMENT" ? "is_hidden" : "hide";
    const r = await this.client.graphPost<{ success?: boolean }>(`/${req.commentId}`, req.accessToken, { [field]: String(req.hidden) });
    if (!r.success) throw new MetaApiError("Meta did not confirm the comment change", 502);
  }

  async privateReply(req: PrivateReplyRequest): Promise<SendReplyResult> {
    const text = req.text.trim();
    if (!text) throw new ReplyValidationError("The reply is empty");
    if (text.length > 1000) throw new ReplyValidationError("Private replies are limited to 1000 characters");
    const r = await this.client.graphPost<{ message_id?: string; id?: string }>(`/${req.pageId}/messages`, req.accessToken, {
      recipient: JSON.stringify({ comment_id: req.commentId }),
      message: JSON.stringify({ text }),
    });
    return { externalMessageId: r.message_id ?? r.id ?? "" };
  }
}

export const MOCK_SEND_FAILURE_MARKER = "[simulate-failure]";

/** Simulated messenger for the Mock Social API: nothing leaves the app. */
export class MockMessenger implements MetaMessenger {
  async send(req: SendReplyRequest): Promise<SendReplyResult> {
    const problems = replyProblems(req);
    if (problems.length) throw new ReplyValidationError(problems.join("; "));
    if (req.text.includes(MOCK_SEND_FAILURE_MARKER)) {
      throw new MetaApiError("(Simulated) Temporary Meta error — the reply was not sent", 500, 2);
    }
    const id = createHash("sha256").update(`${req.accountExternalId}|${req.text}|${Date.now()}|${Math.random()}`).digest("hex").slice(0, 16);
    return { externalMessageId: `mock_out_${id}` };
  }

  async moderateComment(req: ModerateCommentRequest): Promise<void> {
    if (!req.commentId) throw new ReplyValidationError("Missing the comment");
  }

  async privateReply(req: PrivateReplyRequest): Promise<SendReplyResult> {
    const text = req.text.trim();
    if (!text) throw new ReplyValidationError("The reply is empty");
    if (text.length > 1000) throw new ReplyValidationError("Private replies are limited to 1000 characters");
    if (text.includes(MOCK_SEND_FAILURE_MARKER)) throw new MetaApiError("(Simulated) Temporary Meta error — the private reply was not sent", 500, 2);
    const id = createHash("sha256").update(`${req.commentId}|${text}|${Date.now()}`).digest("hex").slice(0, 16);
    return { externalMessageId: `mock_pr_${id}` };
  }
}
