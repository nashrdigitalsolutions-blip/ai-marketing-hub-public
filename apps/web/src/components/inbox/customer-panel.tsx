"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, Lock, Save } from "lucide-react";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ClientApiError } from "@/lib/client-api";
import { ChannelLabel, ConversationStatusBadge, CustomerAvatar, displayName, formatTime, IntentBadge, ModeBadge, type ConversationDetail } from "./inbox-shared";

const CONSENT_HELP: Record<string, string> = {
  UNKNOWN: "Not asked yet. The AI may answer messages the customer sends.",
  GRANTED: "The customer agreed to be contacted.",
  DENIED: "The customer said no: the AI will not reply automatically.",
  WITHDRAWN: "The customer withdrew consent: the AI will not reply automatically.",
};

export function CustomerPanel({
  conversation: c,
  timeZone,
  canEdit,
  onSaved,
}: {
  conversation: ConversationDetail;
  timeZone: string;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const cu = c.customer;
  const [form, setForm] = useState({ name: cu.name ?? "", email: cu.email ?? "", phone: cu.phone ?? "", consentStatus: cu.consentStatus, tags: cu.tags.join(", "), notes: cu.notes ?? "" });
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});

  useEffect(() => {
    setForm({ name: cu.name ?? "", email: cu.email ?? "", phone: cu.phone ?? "", consentStatus: cu.consentStatus, tags: cu.tags.join(", "), notes: cu.notes ?? "" });
    setErrors({});
  }, [cu.id, cu.name, cu.email, cu.phone, cu.consentStatus, cu.tags, cu.notes]);

  async function save() {
    setSaving(true);
    setErrors({});
    try {
      await apiFetch(`/api/v1/inbox/customers/${cu.id}`, {
        method: "PATCH",
        body: {
          name: form.name,
          email: form.email,
          phone: form.phone,
          consentStatus: form.consentStatus,
          tags: form.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          notes: form.notes,
        },
      });
      toast.success("Customer profile saved");
      onSaved();
    } catch (err) {
      if (err instanceof ClientApiError && err.details) setErrors(err.details);
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  const name = displayName(cu);
  const field = (key: "name" | "email" | "phone", label: string, type = "text") => (
    <div className="space-y-1">
      <Label htmlFor={`cust-${key}`} className="text-xs">
        {label}
      </Label>
      <Input id={`cust-${key}`} type={type} value={form[key]} disabled={!canEdit} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className="h-9" />
      {errors[key]?.[0] ? <p className="text-xs text-red-600">{errors[key]![0]}</p> : null}
    </div>
  );

  return (
    <div className="space-y-5 p-4">
      <div className="flex items-center gap-3">
        <CustomerAvatar name={name} size="lg" />
        <div className="min-w-0">
          <p className="truncate font-semibold text-slate-900">{name}</p>
          {cu.username ? <p className="truncate text-xs text-muted-foreground">@{cu.username}</p> : null}
          <div className="mt-1 flex flex-wrap gap-1">
            <Badge variant="outline">{cu.platform === "INSTAGRAM" ? "Instagram" : "Facebook"}</Badge>
            {cu.isMock ? <SimulatedBadge label="Simulated" /> : null}
          </div>
        </div>
      </div>

      <section className="space-y-2 rounded-lg border bg-slate-50/60 p-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <ConversationStatusBadge status={c.status} />
          <ModeBadge mode={c.mode} />
          <IntentBadge intent={c.lastIntent} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-slate-700">
          <dt className="text-muted-foreground">Brand</dt>
          <dd className="truncate">{c.brand.name}</dd>
          <dt className="text-muted-foreground">Account</dt>
          <dd className="truncate">{c.account.name}</dd>
          <dt className="text-muted-foreground">Assigned</dt>
          <dd className="truncate">{c.assignedTo?.name ?? "Nobody"}</dd>
          <dt className="text-muted-foreground">Customer since</dt>
          <dd>{formatTime(cu.createdAt, timeZone)}</dd>
        </dl>
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Profile</h3>
        {field("name", "Name")}
        {field("email", "Email (only if the customer shared it)", "email")}
        {field("phone", "Phone (only if the customer shared it)", "tel")}
        <div className="space-y-1">
          <Label htmlFor="cust-consent" className="text-xs">
            Messaging consent
          </Label>
          <NativeSelect
            id="cust-consent"
            value={form.consentStatus}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, consentStatus: e.target.value as typeof form.consentStatus })}
            className="h-9"
          >
            <option value="UNKNOWN">Unknown</option>
            <option value="GRANTED">Granted</option>
            <option value="DENIED">Denied</option>
            <option value="WITHDRAWN">Withdrawn</option>
          </NativeSelect>
          <p className="text-xs text-muted-foreground">{CONSENT_HELP[form.consentStatus]}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="cust-tags" className="text-xs">
            Tags (comma separated)
          </Label>
          <Input id="cust-tags" value={form.tags} disabled={!canEdit} onChange={(e) => setForm({ ...form, tags: e.target.value })} className="h-9" placeholder="vip, wholesale" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="cust-notes" className="text-xs">
            Internal notes
          </Label>
          <Textarea id="cust-notes" value={form.notes} disabled={!canEdit} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} />
        </div>
        {canEdit ? (
          <Button size="sm" onClick={save} disabled={saving} className="w-full">
            {saving ? <Loader2 className="animate-spin" /> : <Save />} Save profile
          </Button>
        ) : null}
        <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
          <Lock className="mt-0.5 h-3 w-3 shrink-0" /> Only store what the customer shared and the business needs.
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Other conversations</h3>
        {c.otherConversations.length === 0 ? (
          <p className="text-xs text-muted-foreground">None</p>
        ) : (
          <ul className="space-y-1.5">
            {c.otherConversations.map((o) => (
              <li key={o.id}>
                <Link href={`/inbox?c=${o.id}`} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs hover:bg-slate-50">
                  <ChannelLabel channel={o.channel} />
                  <ConversationStatusBadge status={o.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Leads</h3>
        {c.leads.length === 0 ? (
          <p className="text-xs text-muted-foreground">No lead yet. The lead agent adds one when the customer asks about prices, stock or ordering.</p>
        ) : (
          <ul className="space-y-1.5">
            {c.leads.map((l) => (
              <li key={l.id}>
                <Link href={`/leads?lead=${l.id}`} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs transition hover:border-primary/40 hover:bg-primary/5">
                  <span className="truncate">{l.productInterest ?? l.name}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    <span className="font-semibold tabular-nums text-slate-700">{l.score}</span>
                    <Badge variant={l.category === "HOT" ? "danger" : l.category === "WARM" ? "warning" : "secondary"}>{l.category}</Badge>
                    <Badge variant="outline">{l.status}</Badge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
