import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, generateToken, sha256, verifyHmacSha256Signature } from "./crypto";

const key = randomBytes(32).toString("base64");

describe("token encryption", () => {
  it("round-trips secrets with AES-256-GCM", () => {
    const enc = encryptSecret("EAAB-meta-token", key);
    expect(enc).not.toContain("EAAB");
    expect(decryptSecret(enc, key)).toBe("EAAB-meta-token");
  });

  it("uses a random IV per encryption", () => {
    expect(encryptSecret("same", key)).not.toBe(encryptSecret("same", key));
  });

  it("detects tampering", () => {
    const parts = encryptSecret("secret", key).split(":");
    parts[3] = Buffer.from("forged").toString("base64");
    expect(() => decryptSecret(parts.join(":"), key)).toThrow();
  });

  it("rejects a wrong key and placeholder keys", () => {
    const enc = encryptSecret("secret", key);
    expect(() => decryptSecret(enc, randomBytes(32).toString("base64"))).toThrow();
    expect(() => encryptSecret("x", "replace-with-32-byte-base64-key")).toThrow(/not configured/);
  });
});

describe("tokens & signatures", () => {
  it("generates unguessable tokens", () => {
    expect(generateToken()).toHaveLength(43);
    expect(generateToken()).not.toBe(generateToken());
    expect(sha256("a")).toHaveLength(64);
  });

  it("verifies Meta X-Hub-Signature-256", () => {
    const body = JSON.stringify({ object: "page", entry: [] });
    const sig = "sha256=" + createHmac("sha256", "app-secret").update(body).digest("hex");
    expect(verifyHmacSha256Signature(body, sig, "app-secret")).toBe(true);
    expect(verifyHmacSha256Signature(body + " ", sig, "app-secret")).toBe(false);
    expect(verifyHmacSha256Signature(body, sig, "other-secret")).toBe(false);
    expect(verifyHmacSha256Signature(body, null, "app-secret")).toBe(false);
  });
});
