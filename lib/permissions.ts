export const ROLES = ["owner", "admin", "editor", "approver", "analyst", "client"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, { label: string; description: string }> = {
  owner: { label: "Owner", description: "Full access, including billing and deleting the workspace." },
  admin: { label: "Admin", description: "Manage team, accounts, settings and all content." },
  editor: { label: "Editor", description: "Create and edit content, schedule when approval isn't required." },
  approver: { label: "Approver", description: "Review, approve or reject content. Can also edit." },
  analyst: { label: "Analyst", description: "View analytics, run reports, manage campaigns and leads." },
  client: { label: "Client", description: "View content and reports, approve or reject content." },
};

export type Permission =
  | "workspace.manage"
  | "workspace.delete"
  | "billing.manage"
  | "team.manage"
  | "accounts.manage"
  | "brand.edit"
  | "content.create"
  | "content.approve"
  | "content.publish"
  | "media.manage"
  | "analytics.view"
  | "insights.manage"
  | "revenue.manage"
  | "reports.create"
  | "view";

const MATRIX: Record<Role, Permission[]> = {
  owner: [
    "workspace.manage", "workspace.delete", "billing.manage", "team.manage", "accounts.manage", "brand.edit",
    "content.create", "content.approve", "content.publish", "media.manage", "analytics.view", "insights.manage",
    "revenue.manage", "reports.create", "view",
  ],
  admin: [
    "workspace.manage", "team.manage", "accounts.manage", "brand.edit", "content.create", "content.approve",
    "content.publish", "media.manage", "analytics.view", "insights.manage", "revenue.manage", "reports.create", "view",
  ],
  editor: ["content.create", "content.publish", "media.manage", "analytics.view", "insights.manage", "view"],
  approver: ["content.create", "content.approve", "content.publish", "media.manage", "analytics.view", "view"],
  analyst: ["analytics.view", "insights.manage", "revenue.manage", "reports.create", "view"],
  client: ["content.approve", "analytics.view", "view"],
};

export function can(role: string | null | undefined, permission: Permission): boolean {
  if (!role || !(ROLES as readonly string[]).includes(role)) return false;
  return MATRIX[role as Role].includes(permission);
}

/** Roles a member with `actor` role may assign. Only owners create admins; nobody assigns owner. */
export function assignableRoles(actor: string): Role[] {
  if (actor === "owner") return ["admin", "editor", "approver", "analyst", "client"];
  if (actor === "admin") return ["editor", "approver", "analyst", "client"];
  return [];
}
