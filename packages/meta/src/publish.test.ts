import { describe, expect, it } from "vitest";
import { MetaGraphClient } from "./graph";
import { classifyPublishError, GraphPublisher, MockPublisher, publishProblems, PublishValidationError } from "./publish";

type Call = { method: string; path: string; params: Record<string, string> };

function fakeGraph(responses: Record<string, unknown | ((c: Call) => unknown)>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const params = Object.fromEntries((init?.body ? new URLSearchParams(String(init.body)) : url.searchParams).entries());
    const call = { method: init?.method ?? "GET", path: url.pathname.replace(/^\/v\d+\.\d+/, ""), params };
    calls.push(call);
    const key = `${call.method} ${call.path}`;
    const r = responses[key];
    if (r === "timeout") throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const body = typeof r === "function" ? r(call) : (r ?? { error: { message: `unexpected ${key}`, code: 100 } });
    return new Response(JSON.stringify(body), { status: (body as { error?: unknown }).error ? 400 : 200 });
  }) as typeof fetch;
  const client = new MetaGraphClient({ appId: "1", appSecret: "secret", graphVersion: "v21.0", redirectUri: "https://x/cb", fetchImpl, sleep: async () => {} });
  return { client, calls };
}

const base = { accessToken: "page-token", caption: "Hello #tag" };

describe("content checks", () => {
  it("knows what each platform accepts", () => {
    expect(publishProblems("INSTAGRAM", "POST", [], "hi")[0]).toMatch(/at least one image/);
    expect(publishProblems("INSTAGRAM", "CAROUSEL", ["https://a/1.jpg"], "hi")[0]).toMatch(/2 to 10/);
    expect(publishProblems("INSTAGRAM", "REEL", ["https://a/1.mp4"], "hi")).toEqual([]);
    expect(publishProblems("FACEBOOK", "STORY", ["https://a/1.jpg"], "hi")[0]).toMatch(/Stories/);
    expect(publishProblems("FACEBOOK", "POST", [], "Text only")).toEqual([]);
  });
});

describe("GraphPublisher", () => {
  it("publishes an Instagram image via container + media_publish with appsecret_proof", async () => {
    const created: string[] = [];
    const { client, calls } = fakeGraph({
      "POST /ig1/media": { id: "c1" },
      "GET /c1": { status_code: "FINISHED" },
      "POST /ig1/media_publish": { id: "m1" },
      "GET /m1": { permalink: "https://instagram.com/p/x" },
    });
    const r = await new GraphPublisher(client).publish({
      ...base,
      platform: "INSTAGRAM",
      externalId: "ig1",
      contentType: "POST",
      mediaUrls: ["https://cdn/a.jpg"],
      onContainerCreated: (id) => void created.push(id),
    });
    expect(r).toEqual({ externalPostId: "m1", permalink: "https://instagram.com/p/x" });
    expect(created).toEqual(["c1"]);
    expect(calls[0]!.params).toMatchObject({ image_url: "https://cdn/a.jpg", caption: "Hello #tag" });
    expect(calls[0]!.params.appsecret_proof).toMatch(/^[a-f0-9]{64}$/);
  });

  it("reuses an existing container on retry and builds carousels from children", async () => {
    const { client, calls } = fakeGraph({ "GET /c9": { status_code: "FINISHED" }, "POST /ig1/media_publish": { id: "m9" }, "GET /m9": {} });
    await new GraphPublisher(client).publish({ ...base, platform: "INSTAGRAM", externalId: "ig1", contentType: "POST", mediaUrls: ["https://cdn/a.jpg"], existingContainerId: "c9" });
    expect(calls.some((c) => c.path === "/ig1/media")).toBe(false);

    let n = 0;
    const g = fakeGraph({
      "POST /ig1/media": (c: Call) => ({ id: c.params.is_carousel_item ? `child${++n}` : "parent" }),
      "GET /child1": { status_code: "FINISHED" },
      "GET /child2": { status_code: "FINISHED" },
      "GET /parent": { status_code: "FINISHED" },
      "POST /ig1/media_publish": { id: "m2" },
      "GET /m2": {},
    });
    await new GraphPublisher(g.client).publish({ ...base, platform: "INSTAGRAM", externalId: "ig1", contentType: "CAROUSEL", mediaUrls: ["https://cdn/a.jpg", "https://cdn/b.mp4"] });
    const parent = g.calls.find((c) => c.params.media_type === "CAROUSEL")!;
    expect(parent.params.children).toBe("child1,child2");
    expect(g.calls.find((c) => c.params.video_url)!.params.media_type).toBe("VIDEO");
  });

  it("publishes Facebook multi-photo posts as one feed post", async () => {
    let n = 0;
    const { client, calls } = fakeGraph({
      "POST /page1/photos": () => ({ id: `ph${++n}` }),
      "POST /page1/feed": { id: "page1_post" },
      "GET /page1_post": { permalink_url: "https://facebook.com/p" },
    });
    const r = await new GraphPublisher(client).publish({ ...base, platform: "FACEBOOK", externalId: "page1", contentType: "POST", mediaUrls: ["https://a/1.jpg", "https://a/2.jpg"] });
    expect(r.externalPostId).toBe("page1_post");
    const feed = calls.find((c) => c.path === "/page1/feed")!;
    expect(feed.params["attached_media[1]"]).toBe(JSON.stringify({ media_fbid: "ph2" }));
    expect(calls.filter((c) => c.path === "/page1/photos").every((c) => c.params.published === "false")).toBe(true);
  });

  it("treats a write timeout as an unknown outcome (never auto-retried)", async () => {
    const { client } = fakeGraph({ "POST /page1/feed": "timeout" });
    const err = await new GraphPublisher(client).publish({ ...base, platform: "FACEBOOK", externalId: "page1", contentType: "POST", mediaUrls: [] }).catch((e) => e);
    expect(classifyPublishError(err)).toBe("unknown_outcome");
  });

  it("classifies errors", async () => {
    const { client } = fakeGraph({ "POST /ig1/media": { error: { message: "Invalid OAuth access token", code: 190 } } });
    const err = await new GraphPublisher(client).publish({ ...base, platform: "INSTAGRAM", externalId: "ig1", contentType: "POST", mediaUrls: ["https://a/1.jpg"] }).catch((e) => e);
    expect(classifyPublishError(err)).toBe("token");
    expect(classifyPublishError(new PublishValidationError("x"))).toBe("fail");
    const mockErr = await new MockPublisher().publish({ ...base, caption: "x [simulate-failure]", platform: "FACEBOOK", externalId: "p", contentType: "POST", mediaUrls: [] }).catch((e) => e);
    expect(classifyPublishError(mockErr)).toBe("retry");
  });
});
