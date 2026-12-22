import { describe, expect, it } from "vitest";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password";

describe("password hashing", () => {
  it("hashes with bcrypt and verifies", async () => {
    const hash = await hashPassword("Example-Pass123");
    expect(hash).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword("Example-Pass123", hash)).toBe(true);
    expect(await verifyPassword("demo@12345", hash)).toBe(false);
  });

  it("burns equivalent time for unknown users", async () => {
    expect(await burnPasswordCheck("anything")).toBe(false);
  });
});
