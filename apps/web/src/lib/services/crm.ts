import "server-only";
import { prisma, Prisma, type LeadCategory, type LeadStatus, type OpportunityStage, type UserRole } from "@aimh/database";
import { followUpDueAt, isClosedStage, leadStatusAfterStage, STAGE_PROBABILITY, toCsv, type CrmEngine } from "@aimh/crm";
import {
  addDaysToKey,
  dayKey,
  hasPermission,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  STAGE_LABELS,
  zonedTimeToUtc,
  type CreateLeadInput,
  type CreateOpportunityInput,
  type CreateTaskInput,
  type LeadListQuery,
  type MarkNotificationsInput,
  type PipelineQuery,
  type TaskListQuery,
  type UpdateLeadInput,
  type UpdateOpportunityInput,
  type UpdateTaskInput,
} from "@aimh/shared";
import { errors } from "../errors";
import { inboxEngine } from "./inbox";
import { getOrgTimezone } from "./posts";

export function crmEngine(): CrmEngine {
  return inboxEngine().crm;
}

export interface Actor {
  id: string;
  role: UserRole;
  organizationId: string;
}

// ───────────────────────────── Helpers ─────────────────────────────

/** Viewers can see the pipeline but not customers' contact details. */
function canSeeContacts(role: UserRole) {
  return hasPermission(role, "crm:write");
}

export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [user, domain] = email.split("@");
  return `${user!.slice(0, 1)}***@${domain ?? ""}`;
}

export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  return phone.length <= 5 ? "***" : `${phone.slice(0, 4)}***${phone.slice(-3)}`;
}

async function assertAssignee(organizationId: string, userId: string | null | undefined) {
  if (!userId) return;
  const u = await prisma.user.findFirst({ where: { id: userId, organizationId, status: "ACTIVE", role: { not: "VIEWER" } }, select: { id: true } });
  if (!u) throw errors.badRequest("Choose an active team member who can work on leads");
}

async function assertBrand(organizationId: string, brandId: string) {
  const b = await prisma.brand.findFirst({ where: { id: brandId, organizationId, isActive: true }, select: { id: true } });
  if (!b) throw errors.badRequest("Choose an active brand");
}

async function loadLead(organizationId: string, id: string) {
  const lead = await prisma.lead.findFirst({ where: { id, organizationId } });
  if (!lead) throw errors.notFound("Lead not found");
  return lead;
}

/** Start of today and of tomorrow in the workspace's timezone. */
async function dayBounds(organizationId: string, now = new Date()) {
  const tz = await getOrgTimezone(organizationId);
  const today = dayKey(now, tz);
  return {
    tz,
    startOfToday: zonedTimeToUtc(`${today}T00:00`, tz),
    startOfTomorrow: zonedTimeToUtc(`${addDaysToKey(today, 1)}T00:00`, tz),
    inAWeek: zonedTimeToUtc(`${addDaysToKey(today, 8)}T00:00`, tz),
  };
}

async function notifyUser(organizationId: string, userId: string | null | undefined, actorId: string, n: { type: string; title: string; body?: string; href: string; entityType: string; entityId: string }) {
  if (!userId || userId === actorId) return;
  await crmEngine().notify(organizationId, [userId], n);
}

// ───────────────────────────── Leads ─────────────────────────────

const leadListInclude = {
  brand: { select: { id: true, name: true, primaryColor: true } },
  socialAccount: { select: { id: true, name: true, platform: true } },
  assignedTo: { select: { id: true, name: true } },
  opportunities: { where: { stage: { notIn: ["WON", "LOST"] } }, select: { value: true, currency: true } },
  _count: { select: { tasks: { where: { status: "OPEN" } } } },
} satisfies Prisma.LeadInclude;

type LeadRow = Prisma.LeadGetPayload<{ include: typeof leadListInclude }>;

function toLeadListItem(l: LeadRow, role: UserRole) {
  const contacts = canSeeContacts(role);
  return {
    id: l.id,
    name: l.name,
    email: contacts ? l.email : maskEmail(l.email),
    phone: contacts ? l.phone : maskPhone(l.phone),
    source: l.source,
    productInterest: l.productInterest,
    budget: l.budget,
    purchaseTimeframe: l.purchaseTimeframe,
    score: l.score,
    category: l.category,
    status: l.status,
    consentStatus: l.consentStatus,
    lastInteractionAt: l.lastInteractionAt?.toISOString() ?? null,
    nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    conversationId: l.conversationId,
    isMock: l.isMock,
    brand: l.brand,
    socialAccount: l.socialAccount,
    assignedTo: l.assignedTo,
    openTasks: l._count.tasks,
    openValue: l.opportunities.reduce((s, o) => s + Number(o.value), 0),
  };
}
export type LeadListItem = ReturnType<typeof toLeadListItem>;

async function leadWhere(organizationId: string, userId: string, q: Omit<LeadListQuery, "page" | "limit" | "sort">): Promise<Prisma.LeadWhereInput> {
  const where: Prisma.LeadWhereInput = { organizationId };
  if (q.brandId) where.brandId = q.brandId;
  if (q.accountId) where.socialAccountId = q.accountId;
  if (q.status.length) where.status = { in: q.status as LeadStatus[] };
  else if (q.scope === "open") where.status = { notIn: ["WON", "LOST"] };
  else if (q.scope === "closed") where.status = { in: ["WON", "LOST"] };
  if (q.category.length) where.category = { in: q.category as LeadCategory[] };
  if (q.source.length) where.source = { in: q.source as LeadListQuery["source"] };
  if (q.assignee === "me") where.assignedToId = userId;
  else if (q.assignee === "unassigned") where.assignedToId = null;
  else if (q.assignee) where.assignedToId = q.assignee;
  if (q.followUp) {
    const { startOfToday, startOfTomorrow, inAWeek } = await dayBounds(organizationId);
    if (q.followUp === "overdue") where.nextFollowUpAt = { lt: startOfToday };
    else if (q.followUp === "today") where.nextFollowUpAt = { lt: startOfTomorrow };
    else if (q.followUp === "week") where.nextFollowUpAt = { lt: inAWeek };
    else where.nextFollowUpAt = null;
  }
  if (q.q) {
    where.OR = [
      { name: { contains: q.q, mode: "insensitive" } },
      { email: { contains: q.q, mode: "insensitive" } },
      { phone: { contains: q.q } },
      { productInterest: { contains: q.q, mode: "insensitive" } },
    ];
  }
  return where;
}

const ORDER_BY: Record<LeadListQuery["sort"], Prisma.LeadOrderByWithRelationInput[]> = {
  score: [{ score: "desc" }, { lastInteractionAt: { sort: "desc", nulls: "last" } }],
  recent: [{ lastInteractionAt: { sort: "desc", nulls: "last" } }],
  followup: [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { score: "desc" }],
  created: [{ createdAt: "desc" }],
};

export async function listLeads(actor: Actor, q: LeadListQuery) {
  const where = await leadWhere(actor.organizationId, actor.id, q);
  const [rows, total] = await Promise.all([
    prisma.lead.findMany({ where, include: leadListInclude, orderBy: [...ORDER_BY[q.sort], { id: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.lead.count({ where }),
  ]);
  return { leads: rows.map((r) => toLeadListItem(r, actor.role)), total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)) };
}

export async function leadSummary(organizationId: string, brandId?: string | null) {
  const base: Prisma.LeadWhereInput = { organizationId, ...(brandId ? { brandId } : {}) };
  const open: Prisma.LeadWhereInput = { ...base, status: { notIn: ["WON", "LOST"] } };
  const { startOfTomorrow } = await dayBounds(organizationId);
  const weekAgo = new Date(Date.now() - 7 * 86400_000);
  const [openCount, hot, due, newThisWeek, byStatus] = await Promise.all([
    prisma.lead.count({ where: open }),
    prisma.lead.count({ where: { ...open, category: "HOT" } }),
    prisma.lead.count({ where: { ...open, nextFollowUpAt: { lt: startOfTomorrow } } }),
    prisma.lead.count({ where: { ...base, createdAt: { gte: weekAgo } } }),
    prisma.lead.groupBy({ by: ["status"], where: base, _count: true }),
  ]);
  return {
    open: openCount,
    hot,
    followUpsDue: due,
    newThisWeek,
    byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])) as Partial<Record<LeadStatus, number>>,
  };
}

export async function getLead(actor: Actor, id: string) {
  const lead = await prisma.lead.findFirst({
    where: { id, organizationId: actor.organizationId },
    include: {
      brand: { select: { id: true, name: true, primaryColor: true } },
      socialAccount: { select: { id: true, name: true, platform: true } },
      assignedTo: { select: { id: true, name: true } },
      customer: { select: { id: true, name: true, username: true, platform: true } },
      conversation: { select: { id: true, channel: true, lastMessageAt: true, status: true, mode: true } },
      activities: { orderBy: { createdAt: "desc" }, take: 60, include: { actor: { select: { name: true } } } },
      tasks: { orderBy: [{ status: "asc" }, { dueAt: "asc" }], take: 30, include: { assignedTo: { select: { id: true, name: true } } } },
      opportunities: { orderBy: { createdAt: "desc" }, include: { product: { select: { id: true, name: true } }, owner: { select: { id: true, name: true } } } },
    },
  });
  if (!lead) throw errors.notFound("Lead not found");
  const contacts = canSeeContacts(actor.role);
  return {
    id: lead.id,
    name: lead.name,
    email: contacts ? lead.email : maskEmail(lead.email),
    phone: contacts ? lead.phone : maskPhone(lead.phone),
    contactsHidden: !contacts,
    source: lead.source,
    productInterest: lead.productInterest,
    budget: lead.budget,
    purchaseTimeframe: lead.purchaseTimeframe,
    score: lead.score,
    category: lead.category,
    status: lead.status,
    lostReason: lead.lostReason,
    consentStatus: lead.consentStatus,
    notes: lead.notes,
    scoreBreakdown: (Array.isArray(lead.scoreBreakdown) ? lead.scoreBreakdown : []) as { label: string; points: number }[],
    scoredAt: lead.scoredAt?.toISOString() ?? null,
    lastInteractionAt: lead.lastInteractionAt?.toISOString() ?? null,
    nextFollowUpAt: lead.nextFollowUpAt?.toISOString() ?? null,
    closedAt: lead.closedAt?.toISOString() ?? null,
    createdAt: lead.createdAt.toISOString(),
    isMock: lead.isMock,
    brand: lead.brand,
    socialAccount: lead.socialAccount,
    assignedTo: lead.assignedTo,
    customer: lead.customer,
    conversation: lead.conversation ? { ...lead.conversation, lastMessageAt: lead.conversation.lastMessageAt.toISOString() } : null,
    activities: lead.activities.map((a) => ({
      id: a.id,
      type: a.type,
      actorType: a.actorType,
      actorName: a.actor?.name ?? null,
      summary: a.summary,
      createdAt: a.createdAt.toISOString(),
    })),
    tasks: lead.tasks.map(toTaskDto),
    opportunities: lead.opportunities.map(toOpportunityDto),
  };
}
export type LeadDetail = Awaited<ReturnType<typeof getLead>>;

export async function createLead(actor: Actor, input: CreateLeadInput) {
  await assertBrand(actor.organizationId, input.brandId);
  await assertAssignee(actor.organizationId, input.assignedToId);
  const now = new Date();
  const lead = await prisma.lead.create({
    data: {
      organizationId: actor.organizationId,
      brandId: input.brandId,
      name: input.name,
      email: input.email ?? null,
      phone: input.phone ?? null,
      source: input.source,
      productInterest: input.productInterest ?? null,
      budget: input.budget ?? null,
      purchaseTimeframe: input.purchaseTimeframe ?? null,
      status: input.status,
      assignedToId: input.assignedToId ?? null,
      notes: input.notes ?? null,
      consentStatus: input.consentStatus,
      lastInteractionAt: now,
      closedAt: input.status === "WON" || input.status === "LOST" ? now : null,
    },
  });
  const engine = crmEngine();
  await engine.activity(prisma, actor.organizationId, lead.id, "CREATED", "USER", actor.id, "Lead added manually", {});
  const scored = await engine.rescore(lead.id, { actorId: actor.id });
  if (!["WON", "LOST"].includes(input.status)) {
    await prisma.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: input.nextFollowUpAt ?? followUpDueAt(scored?.category ?? "COLD", now) } });
  }
  await notifyUser(actor.organizationId, input.assignedToId, actor.id, {
    type: "lead.assigned",
    title: `New lead assigned to you: ${lead.name}`,
    body: lead.productInterest ? `Interested in ${lead.productInterest}` : undefined,
    href: `/leads?lead=${lead.id}`,
    entityType: "lead",
    entityId: lead.id,
  });
  return getLead(actor, lead.id);
}

export async function updateLead(actor: Actor, id: string, input: UpdateLeadInput) {
  const lead = await loadLead(actor.organizationId, id);
  if (input.assignedToId !== undefined) await assertAssignee(actor.organizationId, input.assignedToId);
  if (input.status === "LOST" && !input.lostReason && !lead.lostReason) throw errors.badRequest("Add a reason when marking a lead as lost");

  const engine = crmEngine();
  const data: Prisma.LeadUncheckedUpdateInput = {};
  const changed: string[] = [];
  for (const key of ["name", "email", "phone", "source", "productInterest", "budget", "purchaseTimeframe", "notes", "consentStatus", "lostReason"] as const) {
    if (input[key] !== undefined && input[key] !== lead[key]) {
      (data as Record<string, unknown>)[key] = input[key];
      changed.push(key);
    }
  }
  if (input.nextFollowUpAt !== undefined) data.nextFollowUpAt = input.nextFollowUpAt;
  if (input.assignedToId !== undefined && input.assignedToId !== lead.assignedToId) data.assignedToId = input.assignedToId;
  const statusChanged = input.status !== undefined && input.status !== lead.status;
  if (statusChanged) {
    data.status = input.status;
    const closing = input.status === "WON" || input.status === "LOST";
    data.closedAt = closing ? new Date() : null;
    if (closing) data.nextFollowUpAt = null;
    if (input.status !== "LOST") data.lostReason = null;
  }
  await prisma.lead.update({ where: { id: lead.id }, data });

  if (statusChanged) {
    await engine.activity(prisma, lead.organizationId, lead.id, "STATUS_CHANGE", "USER", actor.id, `Status changed ${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS[input.status!]}${input.status === "LOST" && (input.lostReason ?? lead.lostReason) ? ` (${input.lostReason ?? lead.lostReason})` : ""}`, {
      from: lead.status,
      to: input.status,
    });
    if (input.status === "WON" || input.status === "LOST") {
      await prisma.task.updateMany({ where: { leadId: lead.id, status: "OPEN" }, data: { status: "CANCELLED" } });
    }
  }
  if (data.assignedToId !== undefined) {
    const who = input.assignedToId ? await prisma.user.findUnique({ where: { id: input.assignedToId }, select: { name: true } }) : null;
    await engine.activity(prisma, lead.organizationId, lead.id, "ASSIGNMENT", "USER", actor.id, who ? `Assigned to ${who.name}` : "Unassigned", { to: input.assignedToId });
    await prisma.task.updateMany({ where: { leadId: lead.id, status: "OPEN", assignedToId: lead.assignedToId }, data: { assignedToId: input.assignedToId ?? null } });
    await notifyUser(actor.organizationId, input.assignedToId, actor.id, {
      type: "lead.assigned",
      title: `Lead assigned to you: ${lead.name}`,
      body: lead.productInterest ? `Interested in ${lead.productInterest}` : undefined,
      href: `/leads?lead=${lead.id}`,
      entityType: "lead",
      entityId: lead.id,
    });
  }
  const detailChanges = changed.filter((c) => c !== "notes" && c !== "lostReason");
  if (detailChanges.length) {
    await engine.activity(prisma, lead.organizationId, lead.id, "AI_UPDATE", "USER", actor.id, `Updated ${detailChanges.join(", ").replace(/([A-Z])/g, " $1").toLowerCase()}`, { fields: detailChanges });
  }
  await engine.rescore(lead.id, { actorId: actor.id });
  return getLead(actor, lead.id);
}

export async function addLeadNote(actor: Actor, id: string, text: string) {
  const lead = await loadLead(actor.organizationId, id);
  await crmEngine().activity(prisma, lead.organizationId, lead.id, "NOTE", "USER", actor.id, text, {});
  return getLead(actor, lead.id);
}

export async function deleteLead(actor: Actor, id: string) {
  const lead = await loadLead(actor.organizationId, id);
  await prisma.lead.delete({ where: { id: lead.id } });
  return { id: lead.id, name: lead.name };
}

export async function rescoreLead(actor: Actor, id: string) {
  const lead = await loadLead(actor.organizationId, id);
  await crmEngine().rescore(lead.id, { actorId: actor.id });
  return getLead(actor, lead.id);
}

const EXPORT_LIMIT = 5000;

/** CSV of the leads matching the filters. Only for crm:manage; exports are audited by the route. */
export async function exportLeadsCsv(actor: Actor, q: LeadListQuery) {
  const where = await leadWhere(actor.organizationId, actor.id, q);
  const rows = await prisma.lead.findMany({ where, include: leadListInclude, orderBy: ORDER_BY[q.sort], take: EXPORT_LIMIT });
  const headers = [
    "Name",
    "Email",
    "Phone",
    "Brand",
    "Social account",
    "Source",
    "Product interest",
    "Budget",
    "Purchase timeframe",
    "Lead score",
    "Category",
    "Status",
    "Assigned to",
    "Last interaction",
    "Next follow-up",
    "Consent",
    "Open pipeline value",
    "Created",
    "Simulated",
  ];
  const csv = toCsv(
    headers,
    rows.map((l) => [
      l.name,
      l.email,
      l.phone,
      l.brand.name,
      l.socialAccount?.name ?? "",
      LEAD_SOURCE_LABELS[l.source],
      l.productInterest,
      l.budget,
      l.purchaseTimeframe,
      l.score,
      l.category,
      LEAD_STATUS_LABELS[l.status],
      l.assignedTo?.name ?? "",
      l.lastInteractionAt,
      l.nextFollowUpAt,
      l.consentStatus,
      l.opportunities.reduce((s, o) => s + Number(o.value), 0),
      l.createdAt,
      l.isMock ? "yes" : "no",
    ]),
  );
  return { csv, count: rows.length, truncated: rows.length === EXPORT_LIMIT };
}

// ───────────────────────────── Tasks ─────────────────────────────

const taskInclude = {
  assignedTo: { select: { id: true, name: true } },
} satisfies Prisma.TaskInclude;

function toTaskDto(t: Prisma.TaskGetPayload<{ include: typeof taskInclude }>) {
  return {
    id: t.id,
    leadId: t.leadId,
    brandId: t.brandId,
    title: t.title,
    notes: t.notes,
    dueAt: t.dueAt.toISOString(),
    status: t.status,
    priority: t.priority,
    source: t.source,
    completedAt: t.completedAt?.toISOString() ?? null,
    assignedTo: t.assignedTo,
  };
}
export type TaskDto = ReturnType<typeof toTaskDto>;

export async function listTasks(actor: Actor, q: TaskListQuery) {
  const { startOfToday, startOfTomorrow } = await dayBounds(actor.organizationId);
  const base: Prisma.TaskWhereInput = { organizationId: actor.organizationId, ...(q.brandId ? { brandId: q.brandId } : {}), ...(q.leadId ? { leadId: q.leadId } : {}) };
  const where: Prisma.TaskWhereInput = { ...base };
  switch (q.view) {
    case "mine":
      Object.assign(where, { status: "OPEN", assignedToId: actor.id });
      break;
    case "all":
      where.status = "OPEN";
      break;
    case "overdue":
      Object.assign(where, { status: "OPEN", dueAt: { lt: startOfToday } });
      break;
    case "today":
      Object.assign(where, { status: "OPEN", dueAt: { lt: startOfTomorrow } });
      break;
    case "upcoming":
      Object.assign(where, { status: "OPEN", dueAt: { gte: startOfTomorrow } });
      break;
    case "done":
      where.status = { in: ["DONE", "CANCELLED"] };
      break;
  }
  const open = { ...base, status: "OPEN" as const };
  const [rows, mine, overdue, today, all] = await Promise.all([
    prisma.task.findMany({
      where,
      include: { ...taskInclude, lead: { select: { id: true, name: true, category: true, score: true, status: true } }, brand: { select: { id: true, name: true, primaryColor: true } } },
      orderBy: q.view === "done" ? [{ completedAt: { sort: "desc", nulls: "last" } }] : [{ dueAt: "asc" }, { priority: "desc" }],
      take: q.limit,
    }),
    prisma.task.count({ where: { ...open, assignedToId: actor.id } }),
    prisma.task.count({ where: { ...open, dueAt: { lt: startOfToday } } }),
    prisma.task.count({ where: { ...open, dueAt: { lt: startOfTomorrow } } }),
    prisma.task.count({ where: open }),
  ]);
  return {
    tasks: rows.map((t) => ({ ...toTaskDto(t), lead: t.lead, brand: t.brand })),
    counts: { mine, overdue, today, all },
  };
}

export async function createTask(actor: Actor, input: CreateTaskInput) {
  let brandId = input.brandId;
  let assignedToId = input.assignedToId;
  if (input.leadId) {
    const lead = await loadLead(actor.organizationId, input.leadId);
    brandId = lead.brandId;
    if (assignedToId === undefined) assignedToId = lead.assignedToId ?? actor.id;
  } else {
    await assertBrand(actor.organizationId, brandId!);
  }
  await assertAssignee(actor.organizationId, assignedToId);
  const task = await prisma.task.create({
    data: {
      organizationId: actor.organizationId,
      brandId: brandId!,
      leadId: input.leadId ?? null,
      assignedToId: assignedToId ?? actor.id,
      createdById: actor.id,
      title: input.title,
      notes: input.notes ?? null,
      dueAt: input.dueAt,
      priority: input.priority,
      source: "MANUAL",
    },
    include: taskInclude,
  });
  if (task.leadId) {
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: task.leadId } });
    if (!lead.nextFollowUpAt || task.dueAt < lead.nextFollowUpAt) await prisma.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: task.dueAt } });
    await crmEngine().activity(prisma, actor.organizationId, task.leadId, "TASK", "USER", actor.id, `Task created: ${task.title}`, { taskId: task.id });
  }
  await notifyUser(actor.organizationId, task.assignedToId, actor.id, {
    type: "task.assigned",
    title: `New task: ${task.title}`,
    href: task.leadId ? `/leads?lead=${task.leadId}` : "/leads?tab=tasks",
    entityType: "task",
    entityId: task.id,
  });
  return toTaskDto(task);
}

export async function updateTask(actor: Actor, id: string, input: UpdateTaskInput) {
  const task = await prisma.task.findFirst({ where: { id, organizationId: actor.organizationId } });
  if (!task) throw errors.notFound("Task not found");
  if (input.assignedToId !== undefined) await assertAssignee(actor.organizationId, input.assignedToId);
  const completing = input.status === "DONE" && task.status !== "DONE";
  const updated = await prisma.task.update({
    where: { id: task.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.assignedToId !== undefined ? { assignedToId: input.assignedToId } : {}),
      ...(input.status !== undefined ? { status: input.status, completedAt: input.status === "DONE" ? new Date() : null } : {}),
    },
    include: taskInclude,
  });
  if (task.leadId && input.status && input.status !== task.status) {
    const engine = crmEngine();
    if (completing) {
      await engine.activity(prisma, actor.organizationId, task.leadId, "TASK", "USER", actor.id, `Completed: ${task.title}`, { taskId: task.id });
      await prisma.lead.update({ where: { id: task.leadId }, data: { lastInteractionAt: new Date() } });
    }
    // The lead's next follow-up is the earliest remaining open task.
    const next = await prisma.task.findFirst({ where: { leadId: task.leadId, status: "OPEN" }, orderBy: { dueAt: "asc" }, select: { dueAt: true } });
    await prisma.lead.update({ where: { id: task.leadId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
  }
  if (input.assignedToId && input.assignedToId !== task.assignedToId) {
    await notifyUser(actor.organizationId, input.assignedToId, actor.id, {
      type: "task.assigned",
      title: `Task assigned to you: ${updated.title}`,
      href: task.leadId ? `/leads?lead=${task.leadId}` : "/leads?tab=tasks",
      entityType: "task",
      entityId: task.id,
    });
  }
  return toTaskDto(updated);
}

export async function deleteTask(actor: Actor, id: string) {
  const task = await prisma.task.findFirst({ where: { id, organizationId: actor.organizationId } });
  if (!task) throw errors.notFound("Task not found");
  await prisma.task.delete({ where: { id: task.id } });
  return { id: task.id };
}

// ───────────────────────────── Opportunities / pipeline ─────────────────────────────

const oppInclude = {
  product: { select: { id: true, name: true } },
  owner: { select: { id: true, name: true } },
} satisfies Prisma.SalesOpportunityInclude;

function toOpportunityDto(o: Prisma.SalesOpportunityGetPayload<{ include: typeof oppInclude }>) {
  return {
    id: o.id,
    leadId: o.leadId,
    brandId: o.brandId,
    title: o.title,
    value: Number(o.value),
    currency: o.currency,
    stage: o.stage,
    probability: o.probability,
    checkoutUrl: o.checkoutUrl,
    expectedCloseDate: o.expectedCloseDate?.toISOString() ?? null,
    closedAt: o.closedAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    product: o.product,
    owner: o.owner,
  };
}
export type OpportunityDto = ReturnType<typeof toOpportunityDto>;

export async function getPipeline(actor: Actor, q: PipelineQuery) {
  const where: Prisma.SalesOpportunityWhereInput = { organizationId: actor.organizationId };
  if (q.brandId) where.brandId = q.brandId;
  if (q.ownerId === "me") where.ownerId = actor.id;
  else if (q.ownerId) where.ownerId = q.ownerId;
  if (q.q) where.OR = [{ title: { contains: q.q, mode: "insensitive" } }, { lead: { name: { contains: q.q, mode: "insensitive" } } }];
  // Closed deals only show for the last 90 days so the board stays focused.
  const since = new Date(Date.now() - 90 * 86400_000);
  where.AND = [{ OR: [{ stage: { notIn: ["WON", "LOST"] } }, { closedAt: { gte: since } }, { closedAt: null, updatedAt: { gte: since } }] }];
  const rows = await prisma.salesOpportunity.findMany({
    where,
    include: {
      ...oppInclude,
      lead: { select: { id: true, name: true, category: true, score: true, isMock: true } },
      brand: { select: { id: true, name: true, primaryColor: true } },
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 500,
  });
  const items = rows.map((o) => ({ ...toOpportunityDto(o), lead: o.lead, brand: o.brand }));
  const open = items.filter((o) => !isClosedStage(o.stage));
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const won = items.filter((o) => o.stage === "WON");
  const lost = items.filter((o) => o.stage === "LOST");
  const wonThisMonth = won.filter((o) => o.closedAt && new Date(o.closedAt) >= monthStart);
  return {
    opportunities: items,
    summary: {
      openCount: open.length,
      openValue: open.reduce((s, o) => s + o.value, 0),
      weightedValue: Math.round(open.reduce((s, o) => s + (o.value * o.probability) / 100, 0)),
      wonThisMonthValue: wonThisMonth.reduce((s, o) => s + o.value, 0),
      wonThisMonthCount: wonThisMonth.length,
      winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
      currency: items[0]?.currency ?? "PKR",
    },
  };
}

async function syncLeadAfterStage(actor: Actor, leadId: string, stage: OpportunityStage, opportunityId: string) {
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
  const otherOpen = await prisma.salesOpportunity.count({ where: { leadId, id: { not: opportunityId }, stage: { notIn: ["WON", "LOST"] } } });
  const next = leadStatusAfterStage(lead.status, stage, otherOpen);
  if (next !== lead.status) {
    const closing = next === "WON" || next === "LOST";
    await prisma.lead.update({
      where: { id: leadId },
      data: { status: next, closedAt: closing ? new Date() : null, ...(closing ? { nextFollowUpAt: null } : {}), ...(next === "LOST" ? { lostReason: lead.lostReason ?? "Deal lost" } : {}) },
    });
    if (closing) await prisma.task.updateMany({ where: { leadId, status: "OPEN" }, data: { status: "CANCELLED" } });
    await crmEngine().activity(prisma, lead.organizationId, leadId, "STATUS_CHANGE", "USER", actor.id, `Status changed ${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS[next]} (deal ${STAGE_LABELS[stage].toLowerCase()})`, {
      from: lead.status,
      to: next,
    });
  }
}

export async function createOpportunity(actor: Actor, input: CreateOpportunityInput) {
  const lead = await loadLead(actor.organizationId, input.leadId);
  await assertAssignee(actor.organizationId, input.ownerId);
  let product: { id: string; name: string; price: Prisma.Decimal; currency: string; productUrl: string | null } | null = null;
  if (input.productId) {
    product = await prisma.product.findFirst({ where: { id: input.productId, organizationId: actor.organizationId, brandId: lead.brandId } });
    if (!product) throw errors.badRequest("Choose a product from this lead's brand");
  }
  // The value comes from the live catalogue price unless a person enters it; the AI never sets prices.
  const value = input.value ?? (product ? Number(product.price) * input.quantity : null);
  if (value === null) throw errors.badRequest("Enter a deal value or choose a product");
  const title = input.title ?? (product ? `${input.quantity} × ${product.name}` : `Deal with ${lead.name}`);
  const opp = await prisma.salesOpportunity.create({
    data: {
      organizationId: actor.organizationId,
      brandId: lead.brandId,
      leadId: lead.id,
      productId: product?.id ?? null,
      ownerId: input.ownerId === undefined ? (lead.assignedToId ?? actor.id) : input.ownerId,
      title,
      value: new Prisma.Decimal(value),
      currency: product?.currency ?? "PKR",
      stage: input.stage,
      probability: input.probability ?? STAGE_PROBABILITY[input.stage],
      checkoutUrl: input.checkoutUrl ?? product?.productUrl ?? null,
      expectedCloseDate: input.expectedCloseDate ?? null,
      closedAt: isClosedStage(input.stage) ? new Date() : null,
    },
    include: oppInclude,
  });
  await crmEngine().activity(prisma, actor.organizationId, lead.id, "OPPORTUNITY", "USER", actor.id, `Deal created: ${title} (${opp.currency} ${value.toLocaleString("en-US")}, ${STAGE_LABELS[input.stage]})`, {
    opportunityId: opp.id,
  });
  await syncLeadAfterStage(actor, lead.id, input.stage, opp.id);
  await crmEngine().rescore(lead.id, { actorId: actor.id });
  return toOpportunityDto(opp);
}

export async function updateOpportunity(actor: Actor, id: string, input: UpdateOpportunityInput) {
  const opp = await prisma.salesOpportunity.findFirst({ where: { id, organizationId: actor.organizationId } });
  if (!opp) throw errors.notFound("Deal not found");
  if (input.ownerId !== undefined) await assertAssignee(actor.organizationId, input.ownerId);
  const stageChanged = input.stage !== undefined && input.stage !== opp.stage;
  const updated = await prisma.salesOpportunity.update({
    where: { id: opp.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.value !== undefined ? { value: new Prisma.Decimal(input.value) } : {}),
      ...(input.expectedCloseDate !== undefined ? { expectedCloseDate: input.expectedCloseDate } : {}),
      ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
      ...(input.checkoutUrl !== undefined ? { checkoutUrl: input.checkoutUrl } : {}),
      ...(stageChanged ? { stage: input.stage, closedAt: isClosedStage(input.stage!) ? new Date() : null } : {}),
      // Moving stages resets the probability to the stage default unless one was given.
      ...(input.probability !== undefined ? { probability: input.probability } : stageChanged ? { probability: STAGE_PROBABILITY[input.stage!] } : {}),
    },
    include: oppInclude,
  });
  const engine = crmEngine();
  if (stageChanged) {
    await engine.activity(prisma, actor.organizationId, opp.leadId, "OPPORTUNITY", "USER", actor.id, `Deal "${opp.title}" moved ${STAGE_LABELS[opp.stage]} → ${STAGE_LABELS[input.stage!]}${input.stage === "LOST" && input.lostReason ? ` (${input.lostReason})` : ""}`, {
      opportunityId: opp.id,
      from: opp.stage,
      to: input.stage,
    });
    if (input.stage === "LOST" && input.lostReason) await prisma.lead.update({ where: { id: opp.leadId }, data: { lostReason: input.lostReason } });
    await syncLeadAfterStage(actor, opp.leadId, input.stage!, opp.id);
    await engine.rescore(opp.leadId, { actorId: actor.id });
  } else if (input.value !== undefined && Number(opp.value) !== input.value) {
    await engine.activity(prisma, actor.organizationId, opp.leadId, "OPPORTUNITY", "USER", actor.id, `Deal "${opp.title}" value changed to ${opp.currency} ${input.value.toLocaleString("en-US")}`, { opportunityId: opp.id });
  }
  return toOpportunityDto(updated);
}

export async function deleteOpportunity(actor: Actor, id: string) {
  const opp = await prisma.salesOpportunity.findFirst({ where: { id, organizationId: actor.organizationId } });
  if (!opp) throw errors.notFound("Deal not found");
  await prisma.salesOpportunity.delete({ where: { id: opp.id } });
  await crmEngine().activity(prisma, actor.organizationId, opp.leadId, "OPPORTUNITY", "USER", actor.id, `Deal deleted: ${opp.title}`, {});
  await crmEngine().rescore(opp.leadId, { actorId: actor.id });
  return { id: opp.id };
}

// ───────────────────────────── Notifications ─────────────────────────────

export async function listNotifications(actor: Actor, limit = 20) {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: actor.id, organizationId: actor.organizationId }, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.notification.count({ where: { userId: actor.id, organizationId: actor.organizationId, readAt: null } }),
  ]);
  return {
    unread,
    notifications: items.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, href: n.href, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() })),
  };
}

export async function markNotifications(actor: Actor, input: MarkNotificationsInput) {
  const where: Prisma.NotificationWhereInput = { userId: actor.id, organizationId: actor.organizationId, readAt: null };
  if ("ids" in input) where.id = { in: input.ids };
  const res = await prisma.notification.updateMany({ where, data: { readAt: new Date() } });
  return { marked: res.count };
}

export async function unreadNotificationCount(actor: Pick<Actor, "id" | "organizationId">) {
  return prisma.notification.count({ where: { userId: actor.id, organizationId: actor.organizationId, readAt: null } });
}

export async function crmFormOptions(organizationId: string, brandId?: string | null) {
  const [team, brands, products] = await Promise.all([
    prisma.user.findMany({ where: { organizationId, status: "ACTIVE", role: { not: "VIEWER" } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.brand.findMany({ where: { organizationId, isActive: true }, select: { id: true, name: true, primaryColor: true }, orderBy: { name: "asc" } }),
    prisma.product.findMany({
      where: { organizationId, isActive: true, ...(brandId ? { brandId } : {}) },
      select: { id: true, name: true, brandId: true, price: true, currency: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return { team, brands, products: products.map((p) => ({ ...p, price: Number(p.price) })) };
}
