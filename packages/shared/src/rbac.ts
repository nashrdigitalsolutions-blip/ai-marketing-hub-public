/**
 * Role-based access control.
 * Roles are ordered from most to least privileged. Permissions are explicit
 * so that every API route declares exactly what it needs.
 */
export const ROLES = ["OWNER", "ADMIN", "MANAGER", "AGENT", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "dashboard:read",
  "brand:read",
  "brand:write",
  "social:read",
  "social:connect",
  "content:read",
  "content:write",
  "content:publish",
  "inbox:read",
  "inbox:reply",
  "crm:read",
  "crm:write",
  /** Export contact data (CSV) and delete leads. */
  "crm:manage",
  "ads:read",
  "ads:manage",
  "analytics:read",
  "approval:read",
  "approval:decide",
  "approval:decide_financial",
  "automation:read",
  "automation:manage",
  "settings:read",
  "settings:write",
  "users:read",
  "users:manage",
  "audit:read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const READ_ALL: Permission[] = [
  "dashboard:read",
  "brand:read",
  "social:read",
  "content:read",
  "inbox:read",
  "crm:read",
  "ads:read",
  "analytics:read",
  "approval:read",
  "automation:read",
  "settings:read",
];

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set(PERMISSIONS),
  ADMIN: new Set(PERMISSIONS),
  MANAGER: new Set<Permission>([
    ...READ_ALL,
    "brand:write",
    "content:write",
    "content:publish",
    "inbox:reply",
    "crm:write",
    "crm:manage",
    "ads:manage",
    "approval:decide",
    "automation:manage",
    "users:read",
  ]),
  AGENT: new Set<Permission>([...READ_ALL, "content:write", "inbox:reply", "crm:write"]),
  VIEWER: new Set<Permission>(READ_ALL),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function permissionsFor(role: Role): Permission[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}

const RANK: Record<Role, number> = { OWNER: 5, ADMIN: 4, MANAGER: 3, AGENT: 2, VIEWER: 1 };

/**
 * A user may only assign roles strictly below their own (OWNER may assign ADMIN
 * and below; the OWNER role itself is never assignable through the API).
 */
export function canAssignRole(actor: Role, target: Role): boolean {
  if (target === "OWNER") return false;
  if (!hasPermission(actor, "users:manage")) return false;
  return RANK[actor] > RANK[target];
}

/** Whether `actor` may modify an existing user who currently holds `targetCurrent`. */
export function canManageUser(actor: Role, targetCurrent: Role): boolean {
  if (!hasPermission(actor, "users:manage")) return false;
  return RANK[actor] > RANK[targetCurrent];
}

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Manager",
  AGENT: "Agent",
  VIEWER: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  OWNER: "Full control including billing-free workspace settings and all approvals.",
  ADMIN: "Manages users, brands, integrations and can approve financial actions.",
  MANAGER: "Runs brands, content, inbox, CRM and ads; approves non-financial actions.",
  AGENT: "Handles inbox replies, drafts content and updates leads.",
  VIEWER: "Read-only access to dashboards and reports.",
};
