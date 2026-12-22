import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual, createHmac } from "node:crypto";

/**
 * Server-only cryptography helpers.
 * - Meta access tokens are encrypted at rest with AES-256-GCM.
 * - Session tokens are random and stored only as SHA-256 hashes.
 */

const VERSION = "v1";

function getKey(raw = process.env.TOKEN_ENCRYPTION_KEY): Buffer {
  if (!raw || raw.startsWith("replace-with")) {
    throw new Error("TOKEN_ENCRYPTION_KEY is not configured. See .env.example.");
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64.");
  }
  return key;
}

export function encryptSecret(plaintext: string, rawKey?: string): string {
  const key = getKey(rawKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), enc.toString("base64")].join(":");
}

export function decryptSecret(payload: string, rawKey?: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(":");
  if (version !== VERSION || !ivB64 || !tagB64 || !dataB64) {
    throw new Error("Unrecognized encrypted payload format");
  }
  const key = getKey(rawKey);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Verifies Meta's `X-Hub-Signature-256` header (HMAC-SHA256 of the raw body). */
export function verifyHmacSha256Signature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header || !header.startsWith("sha256=") || !secret) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return safeEqual(expected, header);
}
