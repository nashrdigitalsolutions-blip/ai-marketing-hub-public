"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2, ShieldCheck } from "lucide-react";
import { AD_OBJECTIVES } from "@aimh/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { errorText } from "@/components/content/post-shared";
import type { AdAccountDto } from "@/lib/services/ads";
import { apiFetch } from "@/lib/client-api";
import { AdCopyPanel, type ChosenCopy } from "./ad-copy-panel";
import { objectiveLabel } from "./ads-shared";

/** Creates a local draft. Launching it is a separate, approved step. */
export function NewCampaignDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  brands: { id: string; name: string }[];
  accounts: AdAccountDto[];
  products: { id: string; name: string; brandId: string }[];
  onCreated: (id: string) => void;
}) {
  const [brandId, setBrandId] = React.useState(props.brands[0]?.id ?? "");
  const accounts = props.accounts.filter((a) => a.brand.id === brandId);
  const [adAccountId, setAdAccountId] = React.useState("");
  const [name, setName] = React.useState("");
  const [objective, setObjective] = React.useState<string>("OUTCOME_LEADS");
  const [dailyBudget, setDailyBudget] = React.useState("");
  const [budgetLimit, setBudgetLimit] = React.useState("");
  const [productId, setProductId] = React.useState("");
  const [copy, setCopy] = React.useState<ChosenCopy | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!accounts.some((a) => a.id === adAccountId)) setAdAccountId(accounts[0]?.id ?? "");
  }, [brandId, accounts, adAccountId]);

  const currency = accounts.find((a) => a.id === adAccountId)?.currency ?? "PKR";
  const daily = Number(dailyBudget);
  const limit = Number(budgetLimit);
  const overLimit = daily > 0 && limit > 0 && daily > limit;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await apiFetch<{ id: string }>("/api/v1/ads/campaigns", {
        method: "POST",
        body: { brandId, adAccountId, name, objective, dailyBudget: daily, budgetLimit: limit, productId: productId || null, ...(copy ? { adCopy: copy } : {}) },
      });
      toast.success("Draft saved. Send it for launch approval when it is ready.");
      props.onOpenChange(false);
      setName("");
      setDailyBudget("");
      setBudgetLimit("");
      setCopy(null);
      props.onCreated(r.id);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogTitle>New campaign draft</DialogTitle>
        <DialogDescription>Drafts stay in this app. Nothing is created on Meta or spent until an owner or admin approves the launch.</DialogDescription>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {props.brands.length > 1 && (
              <div>
                <Label htmlFor="nc-brand">Brand</Label>
                <NativeSelect id="nc-brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} className="mt-1.5">
                  {props.brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <div>
              <Label htmlFor="nc-account">Ad account</Label>
              <NativeSelect id="nc-account" value={adAccountId} onChange={(e) => setAdAccountId(e.target.value)} className="mt-1.5" disabled={accounts.length === 0}>
                {accounts.length === 0 && <option value="">Connect an ad account first</option>}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className={props.brands.length > 1 ? "sm:col-span-2" : ""}>
              <Label htmlFor="nc-name">Campaign name</Label>
              <Input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={3} maxLength={200} className="mt-1.5" placeholder="e.g. Winter collection — leads" />
            </div>
            <div>
              <Label htmlFor="nc-objective">Objective</Label>
              <NativeSelect id="nc-objective" value={objective} onChange={(e) => setObjective(e.target.value)} className="mt-1.5">
                {AD_OBJECTIVES.map((o) => (
                  <option key={o} value={o}>
                    {objectiveLabel(o)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div>
              <Label htmlFor="nc-product">Product (optional)</Label>
              <NativeSelect id="nc-product" value={productId} onChange={(e) => setProductId(e.target.value)} className="mt-1.5">
                <option value="">Whole brand</option>
                {props.products
                  .filter((p) => p.brandId === brandId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div>
              <Label htmlFor="nc-daily">Daily budget ({currency})</Label>
              <Input id="nc-daily" type="number" min={1} step="any" inputMode="decimal" value={dailyBudget} onChange={(e) => setDailyBudget(e.target.value)} required className="mt-1.5" />
            </div>
            <div>
              <Label htmlFor="nc-limit">Budget limit per day ({currency})</Label>
              <Input id="nc-limit" type="number" min={1} step="any" inputMode="decimal" value={budgetLimit} onChange={(e) => setBudgetLimit(e.target.value)} required className="mt-1.5" aria-invalid={overLimit} />
              <p className={overLimit ? "mt-1 text-xs text-red-600" : "mt-1 text-xs text-muted-foreground"}>
                {overLimit ? "The daily budget is above the limit." : "A hard cap: no recommendation or approval can go above it."}
              </p>
            </div>
          </div>

          <div className="rounded-xl border bg-slate-50/70 p-4">
            <p className="mb-3 text-sm font-semibold text-slate-900">Ad copy (optional)</p>
            {brandId && <AdCopyPanel brandId={brandId} objective={objective} productId={productId || null} selected={copy} onSelect={setCopy} />}
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> Saved as a draft — launch needs approval.
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !adAccountId || overLimit}>
                {busy && <Loader2 className="animate-spin" />} Save draft
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
