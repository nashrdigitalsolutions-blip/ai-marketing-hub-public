"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check, Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { BRAND_LANGUAGES } from "@aimh/shared";
import type { GeneratedAdCopy } from "@aimh/ai";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { SimulatedBadge } from "@/components/simulated-badge";
import { errorText } from "@/components/content/post-shared";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

export interface ChosenCopy {
  primaryText: string;
  headline: string;
  description: string;
  cta: string;
}

const LANGUAGE_LABELS: Record<string, string> = { en: "English", ur: "Urdu", "roman-ur": "Roman Urdu" };
const ctaLabel = (c: string) => c.toLowerCase().replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase());

/**
 * Generates grounded ad copy variants and creative ideas; the person picks one.
 * Copy is a suggestion only: nothing is published from here.
 */
export function AdCopyPanel(props: {
  brandId: string;
  objective: string;
  productId?: string | null;
  campaignId?: string | null;
  initial?: { copy: GeneratedAdCopy; simulated: boolean } | null;
  selected?: ChosenCopy | null;
  onSelect: (c: ChosenCopy) => void;
}) {
  const [language, setLanguage] = React.useState<string>("en");
  const [audience, setAudience] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ copy: GeneratedAdCopy; simulated: boolean; warnings: string[]; notice: string | null } | null>(
    props.initial ? { ...props.initial, warnings: [], notice: null } : null,
  );

  async function generate() {
    setBusy(true);
    try {
      const r = await apiFetch<{ copy: GeneratedAdCopy; simulated: boolean; warnings: string[]; notice: string | null }>("/api/v1/ads/copy", {
        method: "POST",
        body: { brandId: props.brandId, objective: props.objective, productId: props.productId || null, language, audience: audience.trim() || undefined, campaignId: props.campaignId ?? null },
      });
      setResult(r);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)_auto] sm:items-end">
        <div>
          <Label htmlFor="copy-lang">Language</Label>
          <NativeSelect id="copy-lang" value={language} onChange={(e) => setLanguage(e.target.value)} className="mt-1.5">
            {BRAND_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABELS[l] ?? l}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor="copy-audience">Audience (optional)</Label>
          <Input id="copy-audience" value={audience} onChange={(e) => setAudience(e.target.value)} maxLength={300} placeholder="e.g. young professionals in Lahore" className="mt-1.5" />
        </div>
        <Button type="button" variant="outline" onClick={generate} disabled={busy || !props.brandId}>
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} {result ? "Regenerate" : "Write ad copy"}
        </Button>
      </div>

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {result.simulated && <SimulatedBadge label="Simulated AI" />}
            <span>Grounded in brand knowledge. Check it before using it in Ads Manager.</span>
          </div>
          {result.notice && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{result.notice}</p>}
          {result.warnings.length > 0 && (
            <ul className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {result.warnings.map((w, i) => (
                <li key={i} className="flex gap-1.5">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {w}
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-2">
            {result.copy.variants.map((v, i) => {
              const chosen = props.selected?.primaryText === v.primaryText && props.selected?.headline === v.headline;
              return (
                <div key={i} className={cn("rounded-xl border bg-white p-3", chosen && "border-primary ring-2 ring-primary/15")}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{v.angle || `Variant ${i + 1}`}</span>
                    <Button type="button" size="sm" variant={chosen ? "default" : "outline"} onClick={() => props.onSelect({ primaryText: v.primaryText, headline: v.headline, description: v.description, cta: v.cta })}>
                      {chosen ? <Check /> : null} {chosen ? "Chosen" : "Use this"}
                    </Button>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-slate-800">{v.primaryText}</p>
                  <p className="mt-2 text-sm font-semibold text-slate-900">{v.headline}</p>
                  {v.description && <p className="text-xs text-muted-foreground">{v.description}</p>}
                  <span className="mt-2 inline-block rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{ctaLabel(v.cta)}</span>
                </div>
              );
            })}
          </div>
          {result.copy.creativeIdeas.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-slate-700">Creative ideas</p>
              <ul className="space-y-1 text-xs text-slate-600">
                {result.copy.creativeIdeas.map((c, i) => (
                  <li key={i}>
                    <span className="font-medium text-slate-800">{c.format.toLowerCase()}:</span> {c.concept}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.copy.audienceNotes && <p className="text-xs text-slate-600"><span className="font-medium text-slate-800">Audience:</span> {result.copy.audienceNotes}</p>}
        </div>
      )}
    </div>
  );
}
