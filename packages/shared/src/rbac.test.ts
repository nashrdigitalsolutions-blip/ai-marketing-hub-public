import { describe, expect, it } from "vitest";
import { canAssignRole, canManageUser, hasPermission, permissionsFor } from "./rbac";

describe("RBAC", () => {
  it("gives owners and admins every permission", () => {
    expect(hasPermission("OWNER", "approval:decide_financial")).toBe(true);
    expect(hasPermission("ADMIN", "users:manage")).toBe(true);
  });

  it("keeps financial approvals away from managers", () => {
    expect(hasPermission("MANAGER", "approval:decide")).toBe(true);
    expect(hasPermission("MANAGER", "approval:decide_financial")).toBe(false);
    expect(hasPermission("MANAGER", "users:manage")).toBe(false);
  });

  it("makes viewers read-only", () => {
    const perms = permissionsFor("VIEWER");
    expect(perms.every((p) => p.endsWith(":read"))).toBe(true);
    expect(hasPermission("VIEWER", "content:write")).toBe(false);
  });

  it("lets agents reply and draft but not publish", () => {
    expect(hasPermission("AGENT", "inbox:reply")).toBe(true);
    expect(hasPermission("AGENT", "content:write")).toBe(true);
    expect(hasPermission("AGENT", "content:publish")).toBe(false);
  });

  it("never allows assigning OWNER and only lower roles", () => {
    expect(canAssignRole("OWNER", "OWNER")).toBe(false);
    expect(canAssignRole("OWNER", "ADMIN")).toBe(true);
    expect(canAssignRole("ADMIN", "ADMIN")).toBe(false);
    expect(canAssignRole("ADMIN", "MANAGER")).toBe(true);
    expect(canAssignRole("MANAGER", "VIEWER")).toBe(false);
  });

  it("prevents managing peers or superiors", () => {
    expect(canManageUser("ADMIN", "OWNER")).toBe(false);
    expect(canManageUser("ADMIN", "ADMIN")).toBe(false);
    expect(canManageUser("OWNER", "ADMIN")).toBe(true);
  });
});
