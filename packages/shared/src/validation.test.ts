import { describe, expect, it } from "vitest";
import { createUserSchema, loginSchema, registerSchema, updateOrganizationSchema } from "./validation";
import { slugify } from "./format";

describe("validation", () => {
  it("normalises email on login", () => {
    expect(loginSchema.parse({ email: "  Owner@Demo.Local ", password: "x" }).email).toBe("owner@demo.local");
  });

  it("enforces password policy on registration", () => {
    const base = { organizationName: "Acme", name: "Ana", email: "a@b.co" };
    expect(registerSchema.safeParse({ ...base, password: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "alllowercase123" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "Valid-Pass123" }).success).toBe(true);
  });

  it("rejects the OWNER role when creating users", () => {
    const r = createUserSchema.safeParse({ name: "Al", email: "a@b.co", password: "Valid-Pass123", role: "OWNER" });
    expect(r.success).toBe(false);
  });

  it("validates currency codes", () => {
    expect(updateOrganizationSchema.parse({ currency: "pkr" }).currency).toBe("PKR");
    expect(updateOrganizationSchema.safeParse({ currency: "RUPEES" }).success).toBe(false);
  });

  it("slugifies names", () => {
    expect(slugify("Chai & Co — Karachi!")).toBe("chai-co-karachi");
  });
});
