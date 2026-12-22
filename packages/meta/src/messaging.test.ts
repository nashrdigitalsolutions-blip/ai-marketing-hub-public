import { describe, expect, it } from "vitest";
import { MetaGraphClient } from "./graph";
import { GraphMessenger, MockMessenger, ReplyValidationError } from "./messaging";
import { parseWebhookPayload } from "./webhook";

function fakeClient() {
  const calls: { url: string; body: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const body = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
    calls.push({ url: String(url), body });
    const id = String(url).includes("/messages") ? { message_id: "m_1", recipient_id: "u" } : { id: "c_1" };
    return new Response(JSON.stringify(id), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const client = new MetaGraphClient({ appId: "1", appSecret: "secret", graphVersion: "v21.0", redirectUri: "https://x.test/cb", fetchImpl, maxRetries: 0 });
  return { client, calls };
}

describe("GraphMessenger", () => {
  it("replies to Messenger and Instagram DMs through the Page Send API", async () => {
    const { client, calls } = fakeClient();
    const m = new GraphMessenger(client);
    expect(await m.send({ channel: "MESSENGER", accountExternalId: "page1", parentPageId: null, accessToken: "tok", recipientId: "psid9", commentId: null, text: "Hi" })).toEqual({ externalMessageId: "m_1" });
    expect(calls[0]!.url).toContain("/page1/messages");
    expect(calls[0]!.body).toMatchObject({ recipient: '{"id":"psid9"}', message: '{"text":"Hi"}', messaging_type: "RESPONSE" });
    expect(calls[0]!.body.appsecret_proof).toBeTruthy();

    await m.send({ channel: "INSTAGRAM_DM", accountExternalId: "ig1", parentPageId: "page1", accessToken: "tok", recipientId: "igsid", commentId: null, text: "Hello", humanAgentTag: true });
    expect(calls[1]!.url).toContain("/page1/messages");
    expect(calls[1]!.body).toMatchObject({ messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" });
  });

  it("replies to comments on the comment itself", async () => {
    const { client, calls } = fakeClient();
    const m = new GraphMessenger(client);
    await m.send({ channel: "FACEBOOK_COMMENT", accountExternalId: "page1", parentPageId: null, accessToken: "tok", recipientId: "u", commentId: "c9", text: "Thanks!" });
    await m.send({ channel: "INSTAGRAM_COMMENT", accountExternalId: "ig1", parentPageId: "page1", accessToken: "tok", recipientId: "u", commentId: "c10", text: "Thanks!" });
    expect(calls[0]!.url).toContain("/c9/comments");
    expect(calls[1]!.url).toContain("/c10/replies");
  });

  it("validates replies before calling Meta", async () => {
    const m = new MockMessenger();
    await expect(m.send({ channel: "INSTAGRAM_DM", accountExternalId: "a", parentPageId: null, accessToken: "", recipientId: "u", commentId: null, text: "x".repeat(1001) })).rejects.toBeInstanceOf(ReplyValidationError);
    await expect(m.send({ channel: "FACEBOOK_COMMENT", accountExternalId: "a", parentPageId: null, accessToken: "", recipientId: "u", commentId: null, text: "ok" })).rejects.toBeInstanceOf(ReplyValidationError);
    await expect(m.send({ channel: "MESSENGER", accountExternalId: "a", parentPageId: null, accessToken: "", recipientId: "u", commentId: null, text: "fail [simulate-failure]" })).rejects.toThrow(/Simulated/);
    expect((await m.send({ channel: "MESSENGER", accountExternalId: "a", parentPageId: null, accessToken: "", recipientId: "u", commentId: null, text: "ok" })).externalMessageId).toMatch(/^mock_out_/);
  });
});

describe("parseWebhookPayload", () => {
  it("extracts Messenger messages and skips echoes, receipts and own messages", () => {
    const events = parseWebhookPayload({
      object: "page",
      entry: [
        {
          id: "page1",
          messaging: [
            { sender: { id: "psid1" }, recipient: { id: "page1" }, timestamp: 1765540000000, message: { mid: "mid.1", text: "Price?" } },
            { sender: { id: "page1" }, recipient: { id: "psid1" }, message: { mid: "mid.2", text: "echo", is_echo: true } },
            { sender: { id: "psid1" }, recipient: { id: "page1" }, read: { watermark: 1 } },
            { sender: { id: "psid2" }, recipient: { id: "page1" }, message: { mid: "mid.3", attachments: [{ type: "image" }] } },
          ],
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ channel: "MESSENGER", accountExternalId: "page1", senderId: "psid1", threadId: "psid1", externalMessageId: "mid.1", text: "Price?" });
    expect(events[0]!.timestamp.toISOString()).toBe(new Date(1765540000000).toISOString());
    expect(events[1]!.text).toBe("[image attachment]");
  });

  it("extracts Facebook and Instagram comments", () => {
    const fb = parseWebhookPayload({
      object: "page",
      entry: [
        {
          id: "page1",
          changes: [
            { field: "feed", value: { item: "comment", verb: "add", comment_id: "p_c1", post_id: "p", parent_id: "p", message: "How much?", from: { id: "u1", name: "Ali Raza" }, created_time: 1765540000 } },
            { field: "feed", value: { item: "comment", verb: "add", comment_id: "p_c2", post_id: "p", parent_id: "p_c1", message: "Me too", from: { id: "u2", name: "Sara" } } },
            { field: "feed", value: { item: "comment", verb: "edited", comment_id: "p_c1", message: "x", from: { id: "u1" } } },
            { field: "feed", value: { item: "comment", verb: "add", comment_id: "p_c3", post_id: "p", message: "Thanks all", from: { id: "page1" } } },
            { field: "feed", value: { item: "reaction", verb: "add" } },
          ],
        },
      ],
    });
    expect(fb.map((e) => [e.channel, e.threadId, e.senderName])).toEqual([
      ["FACEBOOK_COMMENT", "p_c1", "Ali Raza"],
      ["FACEBOOK_COMMENT", "p_c1", "Sara"],
    ]);

    const ig = parseWebhookPayload({
      object: "instagram",
      entry: [
        {
          id: "ig1",
          changes: [{ field: "comments", value: { id: "c1", text: "Love it", from: { id: "u9", username: "chai.fan" }, media: { id: "media1" } } }],
          messaging: [{ sender: { id: "igsid1" }, recipient: { id: "ig1" }, timestamp: 1765540000000, message: { mid: "aWdf", text: "Salam" } }],
        },
      ],
    });
    expect(ig.map((e) => e.channel).sort()).toEqual(["INSTAGRAM_COMMENT", "INSTAGRAM_DM"]);
    expect(ig.find((e) => e.channel === "INSTAGRAM_COMMENT")).toMatchObject({ senderUsername: "chai.fan", postId: "media1", threadId: "c1" });
  });

  it("ignores other objects and malformed payloads", () => {
    expect(parseWebhookPayload({ object: "user", entry: [] })).toEqual([]);
    expect(parseWebhookPayload(null)).toEqual([]);
    expect(parseWebhookPayload({ object: "page", entry: [{ messaging: "x" }] })).toEqual([]);
  });
});
