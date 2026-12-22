import { Bot, CircleDollarSign, FileText, Handshake, Megaphone, MessageSquareText, UserCheck, type LucideIcon } from "lucide-react";
import type { ApprovalTypeName } from "@aimh/shared";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const TYPE_META: Record<ApprovalTypeName, { label: string; icon: LucideIcon; tint: string }> = {
  CONTENT_PUBLISH: { label: "Content", icon: FileText, tint: "bg-indigo-50 text-indigo-600 ring-indigo-100" },
  AI_REPLY: { label: "AI reply", icon: MessageSquareText, tint: "bg-sky-50 text-sky-600 ring-sky-100" },
  SALES_OFFER: { label: "Sales offer", icon: Handshake, tint: "bg-violet-50 text-violet-600 ring-violet-100" },
  AD_CAMPAIGN: { label: "Ad campaign", icon: Megaphone, tint: "bg-amber-50 text-amber-600 ring-amber-100" },
  BUDGET_CHANGE: { label: "Budget", icon: CircleDollarSign, tint: "bg-emerald-50 text-emerald-600 ring-emerald-100" },
  CUSTOMER_ACTION: { label: "Customer", icon: UserCheck, tint: "bg-rose-50 text-rose-600 ring-rose-100" },
};

export function TypeIcon({ type, className }: { type: ApprovalTypeName; className?: string }) {
  const m = TYPE_META[type];
  const Icon = m.icon;
  return (
    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1", m.tint, className)}>
      <Icon className="h-4 w-4" />
    </span>
  );
}

const RISK: Record<string, BadgeProps["variant"]> = { HIGH: "danger", MEDIUM: "warning", LOW: "secondary" };
export function RiskBadge({ risk }: { risk: string }) {
  return <Badge variant={RISK[risk] ?? "secondary"}>{risk === "HIGH" ? "High risk" : risk === "MEDIUM" ? "Medium risk" : "Low risk"}</Badge>;
}

const STATUS: Record<string, { label: string; variant: BadgeProps["variant"] }> = {
  PENDING: { label: "Pending", variant: "warning" },
  APPROVED: { label: "Approved", variant: "info" },
  EXECUTED: { label: "Done", variant: "success" },
  REJECTED: { label: "Rejected", variant: "secondary" },
  FAILED: { label: "Failed", variant: "danger" },
  EXPIRED: { label: "Expired", variant: "secondary" },
};
export function ApprovalStatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, variant: "secondary" as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

export function AgentLabel({ agent, person }: { agent: string | null; person: string | null }) {
  if (agent) {
    return (
      <span className="inline-flex items-center gap-1">
        <Bot className="h-3 w-3" /> {agent}
      </span>
    );
  }
  return <span>{person ?? "A team member"}</span>;
}

export function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** "in 5 h", "in 3 days" or "overdue" */
export function expiresIn(iso: string | null) {
  if (!iso) return null;
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return { text: "overdue", urgent: true };
  const h = ms / 3_600_000;
  if (h < 1) return { text: `in ${Math.max(1, Math.round(ms / 60_000))} min`, urgent: true };
  if (h < 48) return { text: `in ${Math.round(h)} h`, urgent: h < 24 };
  return { text: `in ${Math.round(h / 24)} days`, urgent: false };
}

export const money = (n: number | null | undefined, currency: string) => (n === null || n === undefined ? "—" : `${currency} ${Math.round(n).toLocaleString("en-US")}`);
