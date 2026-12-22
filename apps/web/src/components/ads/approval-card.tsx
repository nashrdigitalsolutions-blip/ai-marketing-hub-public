"use client";

import * as React from "react";
import { toast } from "sonner";
import { Bot, Check, Loader2, X } from "lucide-react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/components/content/post-shared";
import type { AdApprovalDto } from "@/lib/services/ads";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

const STATUS: Record<string, { label: string; variant: BadgeProps["variant"] }> = {
  PENDING: { label: "Waiting for approval", variant: "warning" },
  APPROVED: { label: "Approved", variant: "info" },
  EXECUTED: { label: "Done", variant: "success" },
  REJECTED: { label: "Rejected", variant: "secondary" },
  FAILED: { label: "Failed on Meta", variant: "danger" },
  EXPIRED: { label: "Expired", variant: "secondary" },
};

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

/** One ad-spend approval. Owners and admins decide; approving executes it on Meta. */
export function AdApprovalCard({
  approval,
  campaignName,
  canDecide,
  onDecided,
  onOpenCampaign,
  compact,
}: {
  approval: AdApprovalDto;
  campaignName?: string;
  canDecide: boolean;
  onDecided: () => void;
  onOpenCampaign?: () => void;
  compact?: boolean;
}) {
  const [busy, setBusy] = React.useState<"approve" | "reject" | null>(null);
  const [note, setNote] = React.useState("");
  const [rejecting, setRejecting] = React.useState(false);
  const s = STATUS[approval.status] ?? { label: approval.status, variant: "secondary" as const };

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    try {
      const r = await apiFetch<{ message: string }>(`/api/v1/ads/approvals/${approval.id}`, { method: "POST", body: { decision, note: note.trim() || undefined } });
      toast.success(r.message);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
      setRejecting(false);
      onDecided();
    }
  }

  return (
    <div className={cn("rounded-xl border bg-white p-4", approval.status === "PENDING" && "border-amber-200")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">{approval.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {approval.requestedByAgent ? (
              <span className="inline-flex items-center gap-1">
                <Bot className="h-3.5 w-3.5" /> Recommended by the Ads agent{approval.requestedBy ? `, sent by ${approval.requestedBy}` : ""}
              </span>
            ) : (
              `Requested by ${approval.requestedBy ?? "a team member"}`
            )}{" "}
            · {ago(approval.createdAt)}
            {campaignName && onOpenCampaign ? (
              <>
                {" · "}
                <button className="font-medium text-primary hover:underline" onClick={onOpenCampaign}>
                  {campaignName}
                </button>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {approval.riskLevel === "HIGH" && approval.status === "PENDING" && <Badge variant="danger">High risk</Badge>}
          <Badge variant={s.variant}>{s.label}</Badge>
        </div>
      </div>
      {approval.summary && <p className="mt-2 text-sm text-slate-700">{approval.summary}</p>}
      {!compact && approval.aiReasoning && <p className="mt-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{approval.aiReasoning}</p>}
      {approval.executionError && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{approval.executionError}</p>}
      {approval.decisionNote && approval.status !== "PENDING" && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {approval.decidedBy ? `${approval.decidedBy}: ` : ""}“{approval.decisionNote}”
        </p>
      )}
      {approval.status === "PENDING" &&
        (canDecide ? (
          <div className="mt-3 space-y-2">
            {rejecting && <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="Why not? (optional, shown to the requester)" aria-label="Rejection note" />}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => decide("approve")} disabled={busy !== null}>
                {busy === "approve" ? <Loader2 className="animate-spin" /> : <Check />} Approve and apply
              </Button>
              <Button size="sm" variant="outline" onClick={() => (rejecting ? decide("reject") : setRejecting(true))} disabled={busy !== null}>
                {busy === "reject" ? <Loader2 className="animate-spin" /> : <X />} {rejecting ? "Confirm reject" : "Reject"}
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">An owner or admin has to approve ad spend.</p>
        ))}
    </div>
  );
}
