"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  CalendarDays,
  CalendarPlus,
  Check,
  Copy,
  FilePlus2,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Search,
  SendHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  addDaysToKey,
  BRAND_LANGUAGE_LABELS,
  BRAND_LANGUAGES,
  CAMPAIGN_OBJECTIVES,
  CONTENT_TONES,
  CONTENT_TYPE_LABELS,
  CONTENT_TYPES,
  GENERATION_KIND_INFO,
  GENERATION_KINDS,
  OBJECTIVE_LABELS,
  PLATFORM_LIMITS,
  toLocalInputValue,
  zonedTimeToUtc,
  type GenerationKind,
  type PlatformValue,
  type PostExtras,
} from "@aimh/shared";
import type { GenerationResult } from "@/lib/services/content-ai";
import {
  errorText,
  formatInZone,
  PlatformPreview,
  PostStatusBadge,
  PublicationList,
  ScheduleDialog,
  STATUS_META,
  type AccountLite,
  type PostDto,
  type PostStatus,
} from "@/components/content/post-shared";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/client-api";
import { cn, timeAgo } from "@/lib/utils";

type Brand = { id: string; name: string; primaryColor: string; defaultLanguage: string };
type Product = { id: string; name: string; brandId: string };
type Language = (typeof BRAND_LANGUAGES)[number];
type Objective = (typeof CAMPAIGN_OBJECTIVES)[number];
type ContentType = (typeof CONTENT_TYPES)[number];

interface Props {
  brands: Brand[];
  defaultBrandId: string | null;
  products: Product[];
  accounts: AccountLite[];
  posts: PostDto[];
  counts: Partial<Record<PostStatus, number>>;
  initialPost: PostDto | null;
  timeZone: string;
  ai: { provider: string; model: string };
  can: { write: boolean; publish: boolean; approve: boolean };
}

interface FormState {
  brandId: string;
  productId: string;
  title: string;
  contentType: ContentType;
  caption: string;
  igCaption: string;
  fbCaption: string;
  hashtags: string;
  cta: string;
  media: string;
  language: Language;
  tone: string;
  objective: Objective | "";
  targetAudience: string;
  plannedLocal: string;
  extras: PostExtras;
  aiGenerated: boolean;
  aiSimulated: boolean;
  aiModel: string;
}

const asLanguage = (v: string): Language => ((BRAND_LANGUAGES as readonly string[]).includes(v) ? (v as Language) : "en");

function emptyForm(brand: Brand | undefined): FormState {
  return {
    brandId: brand?.id ?? "",
    productId: "",
    title: "",
    contentType: "POST",
    caption: "",
    igCaption: "",
    fbCaption: "",
    hashtags: "",
    cta: "",
    media: "",
    language: asLanguage(brand?.defaultLanguage ?? "en"),
    tone: "brand default",
    objective: "ENGAGEMENT",
    targetAudience: "",
    plannedLocal: "",
    extras: {},
    aiGenerated: false,
    aiSimulated: false,
    aiModel: "",
  };
}

function formFromPost(p: PostDto, timeZone: string): FormState {
  return {
    brandId: p.brandId,
    productId: p.productId ?? "",
    title: p.title,
    contentType: p.contentType,
    caption: p.caption,
    igCaption: p.platformCaptions.INSTAGRAM ?? "",
    fbCaption: p.platformCaptions.FACEBOOK ?? "",
    hashtags: p.hashtags.map((h) => `#${h}`).join(" "),
    cta: p.cta ?? "",
    media: p.mediaUrls.join("\n"),
    language: asLanguage(p.language),
    tone: p.tone ?? "brand default",
    objective: (p.objective as Objective | null) ?? "",
    targetAudience: p.targetAudience ?? "",
    plannedLocal: p.scheduledAt ? toLocalInputValue(new Date(p.scheduledAt), timeZone) : "",
    extras: p.extras ?? {},
    aiGenerated: p.aiGenerated,
    aiSimulated: p.aiSimulated,
    aiModel: p.aiModel ?? "",
  };
}

function toPayload(f: FormState, timeZone: string) {
  const platformCaptions: Partial<Record<PlatformValue, string>> = {};
  if (f.igCaption.trim()) platformCaptions.INSTAGRAM = f.igCaption.trim();
  if (f.fbCaption.trim()) platformCaptions.FACEBOOK = f.fbCaption.trim();
  let plannedAt: string | null = null;
  if (f.plannedLocal) {
    try {
      plannedAt = zonedTimeToUtc(f.plannedLocal, timeZone).toISOString();
    } catch {
      plannedAt = null;
    }
  }
  return {
    productId: f.productId || null,
    title: f.title.trim() || "Untitled post",
    contentType: f.contentType,
    caption: f.caption,
    hashtags: f.hashtags.split(/[\s,]+/).filter(Boolean),
    mediaUrls: f.media.split(/\s+/).map((s) => s.trim()).filter(Boolean),
    language: f.language,
    tone: f.tone || null,
    objective: f.objective || null,
    cta: f.cta || null,
    targetAudience: f.targetAudience || null,
    platformCaptions,
    extras: f.extras,
    aiGenerated: f.aiGenerated,
    aiSimulated: f.aiSimulated,
    aiModel: f.aiModel || null,
    plannedAt,
  };
}

const LIBRARY_FILTERS: { key: string; label: string; statuses: PostStatus[] }[] = [
  { key: "all", label: "All", statuses: [] },
  { key: "drafts", label: "Drafts", statuses: ["DRAFT"] },
  { key: "pending", label: "Awaiting approval", statuses: ["PENDING_APPROVAL"] },
  { key: "approved", label: "Approved", statuses: ["APPROVED"] },
  { key: "scheduled", label: "Scheduled", statuses: ["SCHEDULED", "PUBLISHING"] },
  { key: "published", label: "Published", statuses: ["PUBLISHED"] },
  { key: "failed", label: "Failed", statuses: ["FAILED"] },
  { key: "rejected", label: "Rejected", statuses: ["REJECTED"] },
];

export function ContentStudio(props: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const { timeZone, can } = props;
  const defaultBrand = props.brands.find((b) => b.id === props.defaultBrandId) ?? props.brands[0];

  const [tab, setTab] = useState(props.initialPost ? "create" : "create");
  const [posts, setPosts] = useState(props.posts);
  useEffect(() => setPosts(props.posts), [props.posts]);

  const [editing, setEditing] = useState<PostDto | null>(props.initialPost);
  const [form, setForm] = useState<FormState>(() => (props.initialPost ? formFromPost(props.initialPost, timeZone) : emptyForm(defaultBrand)));
  const [gen, setGen] = useState<GenerationResult | null>(null);
  const [lastRequest, setLastRequest] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"schedule" | "publish" | null>(null);

  const brand = props.brands.find((b) => b.id === form.brandId);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const status: PostStatus | "NEW" = editing?.status ?? "NEW";
  const locked = status === "PUBLISHED" || status === "PUBLISHING" || Boolean(editing?.publications.some((p) => p.status === "PUBLISHED"));
  const dirty = useMemo(
    () => (editing ? JSON.stringify(toPayload(form, timeZone)) !== JSON.stringify(toPayload(formFromPost(editing, timeZone), timeZone)) : Boolean(form.caption || form.title)),
    [form, editing, timeZone],
  );
  const willReset = Boolean(editing && dirty && ["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED"].includes(editing.status));

  function openPost(p: PostDto | null) {
    setEditing(p);
    setForm(p ? formFromPost(p, timeZone) : emptyForm(brand ?? defaultBrand));
    setGen(null);
    setTab("create");
    router.replace(p ? `${pathname}?post=${p.id}` : pathname, { scroll: false });
  }

  function upsertLocal(p: PostDto) {
    setPosts((list) => [p, ...list.filter((x) => x.id !== p.id)]);
    setEditing(p);
    setForm(formFromPost(p, timeZone));
  }

  // ───── Generation ─────
  async function generate(body: Record<string, unknown>) {
    setBusy("generate");
    try {
      const r = await apiFetch<GenerationResult>("/api/v1/content/generate", { method: "POST", body });
      setGen(r);
      setLastRequest(body);
      const kind = body.kind as GenerationKind;
      if (kind !== "POST_IDEAS" && kind !== "CONTENT_CALENDAR") {
        const c = r.content;
        setForm((f) => ({
          ...f,
          brandId: String(body.brandId),
          productId: String(body.productId ?? ""),
          language: body.language as Language,
          tone: String(body.tone),
          objective: body.objective as Objective,
          targetAudience: String(body.targetAudience ?? ""),
          contentType: GENERATION_KIND_INFO[kind].contentType,
          title: kind === "HASHTAGS" || kind === "CTA" ? f.title || c.title : c.title,
          caption: kind === "HASHTAGS" || kind === "CTA" ? f.caption : c.caption || f.caption,
          igCaption: c.platformCaptions.INSTAGRAM && c.platformCaptions.INSTAGRAM !== c.caption ? c.platformCaptions.INSTAGRAM : kind === "HASHTAGS" || kind === "CTA" ? f.igCaption : "",
          fbCaption: c.platformCaptions.FACEBOOK && c.platformCaptions.FACEBOOK !== c.caption ? c.platformCaptions.FACEBOOK : kind === "HASHTAGS" || kind === "CTA" ? f.fbCaption : "",
          hashtags: c.hashtags.length ? c.hashtags.map((h) => `#${h}`).join(" ") : f.hashtags,
          cta: c.cta || f.cta,
          extras: {
            ...(kind === "HASHTAGS" || kind === "CTA" ? f.extras : {}),
            ...(c.slides ? { slides: c.slides } : {}),
            ...(c.script ? { script: c.script } : {}),
            ...(c.productDescription ? { productDescription: c.productDescription } : {}),
            ...(c.ctaOptions ? { ctaOptions: c.ctaOptions } : {}),
          },
          aiGenerated: true,
          aiSimulated: r.simulated,
          aiModel: r.model,
        }));
      }
      if (r.notice) toast.info(r.notice);
      else toast.success(`Generated in ${(r.durationMs / 1000).toFixed(1)}s`);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  // ───── Save & lifecycle ─────
  async function save(): Promise<PostDto | null> {
    if (!form.brandId) {
      toast.error("Choose a brand");
      return null;
    }
    setBusy("save");
    try {
      const payload = toPayload(form, timeZone);
      if (editing) {
        const r = await apiFetch<{ post: PostDto; resetToDraft: boolean }>(`/api/v1/posts/${editing.id}`, { method: "PATCH", body: payload });
        upsertLocal(r.post);
        toast.success(r.resetToDraft ? "Saved. The post went back to draft and needs approval again." : "Changes saved");
        router.refresh();
        return r.post;
      }
      const r = await apiFetch<{ post: PostDto }>("/api/v1/posts", { method: "POST", body: { ...payload, brandId: form.brandId } });
      upsertLocal(r.post);
      router.replace(`${pathname}?post=${r.post.id}`, { scroll: false });
      toast.success("Draft saved");
      router.refresh();
      return r.post;
    } catch (err) {
      toast.error(errorText(err));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function ensureSaved() {
    if (editing && !dirty) return editing;
    return save();
  }

  async function action(name: string, path: string, body?: unknown, success?: string) {
    const p = await ensureSaved();
    if (!p) return;
    setBusy(name);
    try {
      const r = await apiFetch<{ post: PostDto }>(`/api/v1/posts/${p.id}/${path}`, { method: "POST", body: body ?? {} });
      upsertLocal(r.post);
      if (success) toast.success(success);
      router.refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function duplicate() {
    if (!editing) return;
    setBusy("duplicate");
    try {
      const r = await apiFetch<{ post: PostDto }>(`/api/v1/posts/${editing.id}/duplicate`, { method: "POST", body: {} });
      upsertLocal(r.post);
      router.replace(`${pathname}?post=${r.post.id}`, { scroll: false });
      toast.success("Duplicated as a new draft");
      router.refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!editing || !window.confirm(`Delete "${editing.title}"? This can't be undone.`)) return;
    setBusy("delete");
    try {
      await apiFetch(`/api/v1/posts/${editing.id}`, { method: "DELETE" });
      setPosts((l) => l.filter((x) => x.id !== editing.id));
      openPost(null);
      toast.success("Post deleted");
      router.refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const warnings = editing && !dirty ? editing.aiWarnings : (gen?.warnings ?? editing?.aiWarnings ?? []);
  const captionLength = (form.igCaption || form.caption).length + (form.hashtags ? form.hashtags.length + 2 : 0);
  const hashtagCount = form.hashtags.split(/[\s,]+/).filter(Boolean).length;
  const productOptions = props.products.filter((p) => p.brandId === form.brandId);
  const previewPost = toPayload(form, timeZone);

  return (
    <div>
      <PageHeader
        title="Content Studio"
        description="Generate on-brand captions, scripts and plans from your brand knowledge, then edit, approve, schedule and publish."
        actions={
          <>
            {props.ai.provider === "mock" ? (
              <SimulatedBadge label="AI: simulated" />
            ) : (
              <Badge variant="outline" className="gap-1">
                <Bot className="h-3 w-3" /> {props.ai.provider === "groq" ? "Groq" : "Ollama"} · {props.ai.model}
              </Badge>
            )}
            <Button variant="outline" asChild>
              <Link href="/calendar">
                <CalendarDays className="h-4 w-4" /> Calendar
              </Link>
            </Button>
            {can.write && (
              <Button onClick={() => openPost(null)}>
                <Plus className="h-4 w-4" /> New post
              </Button>
            )}
          </>
        }
      />

      {props.brands.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          Create a brand first on the{" "}
          <Link className="text-primary underline" href="/knowledge">
            Brand Knowledge
          </Link>{" "}
          page.
        </Card>
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-5">
            <TabsTrigger value="create">
              <Wand2 /> Create
            </TabsTrigger>
            <TabsTrigger value="library">
              <FilePlus2 /> Library <span className="text-xs text-muted-foreground">({posts.length})</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="create">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
              <GeneratorCard
                brands={props.brands}
                products={props.products}
                defaultBrandId={form.brandId || defaultBrand?.id || ""}
                busy={busy === "generate"}
                canWrite={can.write}
                onGenerate={generate}
                onRegenerate={lastRequest ? () => generate({ ...lastRequest, previousCaption: form.caption || null }) : null}
              />

              <div className="min-w-0 space-y-5">
                {gen?.content.ideas && gen.content.ideas.length > 0 && (
                  <IdeasCard
                    ideas={gen.content.ideas}
                    simulated={gen.simulated}
                    onUse={(idea) =>
                      lastRequest &&
                      generate({
                        ...lastRequest,
                        kind: idea.contentType === "REEL" ? "REEL_SCRIPT" : idea.contentType === "CAROUSEL" ? "CAROUSEL" : "CAPTION",
                        notes: `${idea.title}. ${idea.angle}`,
                        previousCaption: null,
                      })
                    }
                    onClose={() => setGen(null)}
                  />
                )}
                {gen?.content.calendar && gen.content.calendar.length > 0 && lastRequest && (
                  <CalendarPlanCard
                    result={gen}
                    request={lastRequest}
                    timeZone={timeZone}
                    canWrite={can.write}
                    onAdded={(added) => {
                      setPosts((l) => [...added, ...l]);
                      router.refresh();
                    }}
                    onClose={() => setGen(null)}
                  />
                )}

                <Card className="p-4 sm:p-5">
                  <div className="mb-4 flex flex-wrap items-center gap-2">
                    <h2 className="mr-auto text-base font-semibold">{editing ? "Edit post" : "New post"}</h2>
                    {editing ? <PostStatusBadge status={editing.status} /> : <Badge variant="secondary">Unsaved</Badge>}
                    {form.aiGenerated && (form.aiSimulated ? <SimulatedBadge label="Simulated AI" /> : <Badge variant="info">AI · {form.aiModel}</Badge>)}
                    {editing?.recurrenceRule && <Badge variant="outline">Repeats {editing.recurrenceRule.toLowerCase()}</Badge>}
                  </div>

                  {locked && (
                    <Notice tone="info">This post is live on at least one account, so it can&apos;t be edited. Duplicate it to make a new version.</Notice>
                  )}
                  {willReset && <Notice tone="warn">Saving these changes sends the post back to draft and cancels anything not yet published. It will need approval again.</Notice>}
                  {editing?.status === "REJECTED" && <Notice tone="warn">This post was rejected. Edit it and submit it again.</Notice>}

                  <div className="grid grid-cols-1 gap-5 2xl:grid-cols-[minmax(0,1fr)_320px]">
                    <fieldset disabled={locked || !can.write} className="min-w-0 space-y-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="f-brand">Brand</Label>
                          <NativeSelect
                            id="f-brand"
                            value={form.brandId}
                            disabled={Boolean(editing)}
                            onChange={(e) => {
                              const b = props.brands.find((x) => x.id === e.target.value);
                              setForm((f) => ({ ...f, brandId: e.target.value, productId: "", language: asLanguage(b?.defaultLanguage ?? f.language) }));
                            }}
                          >
                            {props.brands.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </NativeSelect>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="f-product">Product (optional)</Label>
                          <NativeSelect id="f-product" value={form.productId} onChange={(e) => set("productId", e.target.value)}>
                            <option value="">No specific product</option>
                            {productOptions.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </NativeSelect>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
                        <div className="space-y-1.5">
                          <Label htmlFor="f-title">Title (internal)</Label>
                          <Input id="f-title" value={form.title} maxLength={140} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Weekend chai promo" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="f-type">Format</Label>
                          <NativeSelect id="f-type" value={form.contentType} onChange={(e) => set("contentType", e.target.value as ContentType)}>
                            {CONTENT_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {CONTENT_TYPE_LABELS[t]}
                              </option>
                            ))}
                          </NativeSelect>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="f-caption">Caption</Label>
                          <span className={cn("text-xs tabular-nums", captionLength > PLATFORM_LIMITS.INSTAGRAM.captionMax ? "text-red-600" : "text-muted-foreground")}>
                            {captionLength} / {PLATFORM_LIMITS.INSTAGRAM.captionMax} (Instagram, incl. hashtags)
                          </span>
                        </div>
                        <Textarea id="f-caption" dir="auto" rows={7} value={form.caption} onChange={(e) => set("caption", e.target.value)} placeholder="Write a caption or generate one" />
                      </div>

                      <details className="rounded-xl border p-3" open={Boolean(form.igCaption || form.fbCaption)}>
                        <summary className="cursor-pointer text-sm font-medium">Customize per platform (optional)</summary>
                        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                          {(["INSTAGRAM", "FACEBOOK"] as const).map((p) => (
                            <div key={p} className="space-y-1.5">
                              <Label htmlFor={`f-${p}`} className="inline-flex items-center gap-1.5">
                                <PlatformIcon platform={p} className="h-3.5 w-3.5" /> {p === "INSTAGRAM" ? "Instagram" : "Facebook"} caption
                              </Label>
                              <Textarea
                                id={`f-${p}`}
                                dir="auto"
                                rows={4}
                                value={p === "INSTAGRAM" ? form.igCaption : form.fbCaption}
                                onChange={(e) => set(p === "INSTAGRAM" ? "igCaption" : "fbCaption", e.target.value)}
                                placeholder="Leave empty to use the main caption"
                              />
                            </div>
                          ))}
                        </div>
                      </details>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Label htmlFor="f-tags">Hashtags</Label>
                            <span className={cn("text-xs", hashtagCount > PLATFORM_LIMITS.INSTAGRAM.hashtagsMax ? "text-red-600" : "text-muted-foreground")}>
                              {hashtagCount} / {PLATFORM_LIMITS.INSTAGRAM.hashtagsMax}
                            </span>
                          </div>
                          <Input id="f-tags" value={form.hashtags} onChange={(e) => set("hashtags", e.target.value)} placeholder="#chai #lahore" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="f-cta">Call to action</Label>
                          <Input id="f-cta" dir="auto" value={form.cta} maxLength={200} onChange={(e) => set("cta", e.target.value)} placeholder="DM us to order" />
                          {form.extras.ctaOptions && form.extras.ctaOptions.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {form.extras.ctaOptions.map((c) => (
                                <button key={c} type="button" onClick={() => set("cta", c)} className="rounded-full border px-2 py-0.5 text-xs hover:bg-slate-50" dir="auto">
                                  {c}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="f-media">Media URLs (one per line, public https)</Label>
                        <Textarea
                          id="f-media"
                          rows={2}
                          value={form.media}
                          onChange={(e) => set("media", e.target.value)}
                          placeholder="https://cdn.example.com/photo.jpg"
                          className="font-mono text-xs"
                        />
                        <p className="text-xs text-muted-foreground">Instagram needs at least one image or video. Reels need one .mp4/.mov; carousels 2–10 items.</p>
                      </div>

                      <ExtrasEditor extras={form.extras} onChange={(extras) => set("extras", extras)} />

                      {(status === "NEW" || status === "DRAFT" || status === "APPROVED" || status === "PENDING_APPROVAL" || status === "REJECTED") && (
                        <div className="space-y-1.5 sm:max-w-xs">
                          <Label htmlFor="f-planned">Planned date ({timeZone})</Label>
                          <Input id="f-planned" type="datetime-local" value={form.plannedLocal} onChange={(e) => set("plannedLocal", e.target.value)} />
                          <p className="text-xs text-muted-foreground">Shows on the calendar. Nothing is published until it&apos;s approved and scheduled.</p>
                        </div>
                      )}
                    </fieldset>

                    <div className="min-w-0 space-y-4">
                      {warnings.length > 0 && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                          <div className="mb-1 flex items-center gap-1.5 font-medium">
                            <AlertTriangle className="h-4 w-4" /> Check before publishing
                          </div>
                          <ul className="list-disc space-y-1 pl-5 text-xs">
                            {warnings.map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <PreviewTabs brandName={brand?.name ?? "Brand"} post={previewPost} />
                      {editing && editing.publications.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-sm font-medium">Publishing</h3>
                          <PublicationList post={editing} timeZone={timeZone} />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
                    {can.write && !locked && (
                      <Button variant={editing && !dirty ? "outline" : "default"} onClick={save} disabled={Boolean(busy) || (Boolean(editing) && !dirty)}>
                        {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                        {editing ? "Save changes" : "Save draft"}
                      </Button>
                    )}
                    {can.write && !can.approve && (status === "NEW" || status === "DRAFT" || status === "REJECTED") && (
                      <Button variant="outline" disabled={Boolean(busy)} onClick={() => action("submit", "submit", {}, "Sent for approval")}>
                        {busy === "submit" ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizontal className="h-4 w-4" />} Submit for approval
                      </Button>
                    )}
                    {can.approve && (status === "NEW" || status === "DRAFT" || status === "PENDING_APPROVAL" || status === "REJECTED") && (
                      <Button variant="outline" disabled={Boolean(busy)} onClick={() => action("approve", "approve", {}, "Approved — ready to schedule")}>
                        {busy === "approve" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Approve
                      </Button>
                    )}
                    {can.approve && status === "PENDING_APPROVAL" && (
                      <Button
                        variant="outline"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          const note = window.prompt("Reason for rejecting (optional)") ?? undefined;
                          void action("reject", "reject", { note: note || null }, "Rejected");
                        }}
                      >
                        <X className="h-4 w-4" /> Reject
                      </Button>
                    )}
                    {can.publish && editing && !dirty && ["APPROVED", "SCHEDULED", "FAILED"].includes(editing.status) && (
                      <>
                        <Button onClick={() => setDialog("schedule")} disabled={Boolean(busy)}>
                          <CalendarPlus className="h-4 w-4" /> {editing.status === "APPROVED" ? "Schedule" : "Change schedule"}
                        </Button>
                        <Button variant="outline" onClick={() => setDialog("publish")} disabled={Boolean(busy)}>
                          <Rocket className="h-4 w-4" /> Publish now
                        </Button>
                      </>
                    )}
                    <div className="ml-auto flex flex-wrap gap-2">
                      {editing?.scheduledAt && (
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/calendar?date=${editing.scheduledAt.slice(0, 10)}`}>
                            <CalendarDays className="h-4 w-4" /> View in calendar
                          </Link>
                        </Button>
                      )}
                      {can.write && editing && (
                        <Button variant="ghost" size="sm" onClick={duplicate} disabled={Boolean(busy)}>
                          <Copy className="h-4 w-4" /> Duplicate
                        </Button>
                      )}
                      {can.write && editing && !locked && (
                        <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700" onClick={remove} disabled={Boolean(busy)}>
                          <Trash2 className="h-4 w-4" /> Delete
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="library">
            <Library posts={posts} counts={props.counts} timeZone={timeZone} onOpen={openPost} activeId={editing?.id ?? null} />
          </TabsContent>
        </Tabs>
      )}

      <ScheduleDialog
        open={dialog !== null}
        onOpenChange={(v) => !v && setDialog(null)}
        post={editing}
        accounts={props.accounts}
        timeZone={timeZone}
        mode={dialog ?? "schedule"}
        onDone={(p) => {
          upsertLocal(p);
          router.refresh();
        }}
      />
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "mb-4 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm",
        tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-blue-200 bg-blue-50 text-blue-900",
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

// ───────────────────────────── Generator ─────────────────────────────

function GeneratorCard({
  brands,
  products,
  defaultBrandId,
  busy,
  canWrite,
  onGenerate,
  onRegenerate,
}: {
  brands: Brand[];
  products: Product[];
  defaultBrandId: string;
  busy: boolean;
  canWrite: boolean;
  onGenerate: (body: Record<string, unknown>) => void;
  onRegenerate: (() => void) | null;
}) {
  const [brandId, setBrandId] = useState(defaultBrandId);
  const brand = brands.find((b) => b.id === brandId);
  const [productId, setProductId] = useState("");
  const [kind, setKind] = useState<GenerationKind>("CAPTION");
  const [platforms, setPlatforms] = useState<PlatformValue[]>(["INSTAGRAM", "FACEBOOK"]);
  const [objective, setObjective] = useState<Objective>("ENGAGEMENT");
  const [audience, setAudience] = useState("");
  const [tone, setTone] = useState("brand default");
  const [language, setLanguage] = useState<Language>(asLanguage(brand?.defaultLanguage ?? "en"));
  const [notes, setNotes] = useState("");
  const [days, setDays] = useState(7);

  return (
    <Card className="h-fit p-4 sm:p-5 lg:sticky lg:top-4">
      <div className="mb-4 flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" />
        <h2 className="text-base font-semibold">AI generator</h2>
      </div>
      <form
        className="space-y-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          onGenerate({
            brandId,
            productId: productId || null,
            kind,
            platforms,
            objective,
            targetAudience: audience || null,
            tone,
            language,
            notes: notes || null,
            days,
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="g-brand">Brand</Label>
          <NativeSelect
            id="g-brand"
            value={brandId}
            onChange={(e) => {
              setBrandId(e.target.value);
              setProductId("");
              setLanguage(asLanguage(brands.find((b) => b.id === e.target.value)?.defaultLanguage ?? language));
            }}
          >
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-product">Product</Label>
          <NativeSelect id="g-product" value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Brand-level (no product)</option>
            {products
              .filter((p) => p.brandId === brandId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-kind">What to create</Label>
          <NativeSelect id="g-kind" value={kind} onChange={(e) => setKind(e.target.value as GenerationKind)}>
            {GENERATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {GENERATION_KIND_INFO[k].label}
              </option>
            ))}
          </NativeSelect>
          <p className="text-xs text-muted-foreground">{GENERATION_KIND_INFO[kind].description}</p>
        </div>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Platforms</legend>
          <div className="flex gap-2">
            {(["INSTAGRAM", "FACEBOOK"] as const).map((p) => (
              <label key={p} className={cn("flex flex-1 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", platforms.includes(p) && "border-primary/50 bg-primary/5")}>
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={platforms.includes(p)}
                  onChange={(e) => setPlatforms((s) => (e.target.checked ? [...s, p] : s.filter((x) => x !== p)))}
                />
                <PlatformIcon platform={p} className="h-4 w-4" />
                {p === "INSTAGRAM" ? "Instagram" : "Facebook"}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="g-objective">Objective</Label>
            <NativeSelect id="g-objective" value={objective} onChange={(e) => setObjective(e.target.value as Objective)}>
              {CAMPAIGN_OBJECTIVES.map((o) => (
                <option key={o} value={o}>
                  {OBJECTIVE_LABELS[o]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="g-language">Language</Label>
            <NativeSelect id="g-language" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              {BRAND_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {BRAND_LANGUAGE_LABELS[l]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="g-tone">Tone</Label>
            <NativeSelect id="g-tone" value={tone} onChange={(e) => setTone(e.target.value)}>
              {CONTENT_TONES.map((t) => (
                <option key={t} value={t}>
                  {t[0]!.toUpperCase() + t.slice(1)}
                </option>
              ))}
            </NativeSelect>
          </div>
          {kind === "CONTENT_CALENDAR" && (
            <div className="space-y-1.5">
              <Label htmlFor="g-days">Days</Label>
              <NativeSelect id="g-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[7, 14, 30].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-audience">Target audience</Label>
          <Input id="g-audience" value={audience} maxLength={300} onChange={(e) => setAudience(e.target.value)} placeholder="e.g. Students in Lahore who love tea" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-notes">Notes for the AI (optional)</Label>
          <Textarea id="g-notes" rows={2} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="Angle, occasion, things to mention…" />
        </div>
        <p className="text-xs text-muted-foreground">The AI only uses your brand knowledge and live catalogue. It won&apos;t invent prices, stock, discounts or policies.</p>
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" disabled={!canWrite || busy || platforms.length === 0 || !brandId}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate
          </Button>
          {onRegenerate && (
            <Button type="button" variant="outline" disabled={!canWrite || busy} onClick={onRegenerate} title="Generate a different version">
              <RefreshCw className="h-4 w-4" /> Regenerate
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}

// ───────────────────────────── Ideas & calendar plan ─────────────────────────────

function IdeasCard({
  ideas,
  simulated,
  onUse,
  onClose,
}: {
  ideas: NonNullable<GenerationResult["content"]["ideas"]>;
  simulated: boolean;
  onUse: (idea: NonNullable<GenerationResult["content"]["ideas"]>[number]) => void;
  onClose: () => void;
}) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Post ideas</h2>
        {simulated && <SimulatedBadge label="Simulated AI" />}
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close ideas">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {ideas.map((idea) => (
          <li key={idea.title} className="flex flex-col gap-2 rounded-xl border p-3">
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 text-sm font-medium" dir="auto">
                {idea.title}
              </span>
              <Badge variant="outline">{CONTENT_TYPE_LABELS[idea.contentType]}</Badge>
            </div>
            <p className="text-xs text-muted-foreground" dir="auto">
              {idea.angle}
            </p>
            <Button size="sm" variant="outline" className="self-start" onClick={() => onUse(idea)}>
              <Wand2 className="h-3.5 w-3.5" /> Write this
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function CalendarPlanCard({
  result,
  request,
  timeZone,
  canWrite,
  onAdded,
  onClose,
}: {
  result: GenerationResult;
  request: Record<string, unknown>;
  timeZone: string;
  canWrite: boolean;
  onAdded: (posts: PostDto[]) => void;
  onClose: () => void;
}) {
  const entries = result.content.calendar ?? [];
  const [picked, setPicked] = useState<number[]>(() => entries.map((_, i) => i));
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);

  async function addDrafts() {
    setBusy(true);
    try {
      const posts = picked.map((i) => {
        const e = entries[i]!;
        return {
          brandId: request.brandId,
          productId: request.productId ?? null,
          title: e.title.slice(0, 140),
          contentType: e.contentType,
          caption: e.caption,
          hashtags: result.content.hashtags,
          language: request.language,
          tone: request.tone,
          objective: request.objective,
          aiGenerated: true,
          aiSimulated: result.simulated,
          aiModel: result.model,
          plannedAt: zonedTimeToUtc(`${addDaysToKey(result.startDate, e.dayOffset)}T${e.time}`, timeZone).toISOString(),
        };
      });
      const r = await apiFetch<{ posts: PostDto[] }>("/api/v1/posts/drafts", { method: "POST", body: { posts } });
      onAdded(r.posts);
      setAdded(true);
      toast.success(`Added ${r.posts.length} dated drafts. Approve and schedule them from the calendar.`);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">{result.content.title}</h2>
        {result.simulated && <SimulatedBadge label="Simulated AI" />}
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close plan">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <ul className="divide-y rounded-xl border">
        {entries.map((e, i) => {
          const day = addDaysToKey(result.startDate, e.dayOffset);
          return (
            <li key={i} className="flex items-start gap-3 p-3 text-sm">
              <input
                type="checkbox"
                aria-label={`Include ${e.title}`}
                className="mt-1 h-4 w-4"
                checked={picked.includes(i)}
                disabled={added}
                onChange={(ev) => setPicked((s) => (ev.target.checked ? [...s, i] : s.filter((x) => x !== i)))}
              />
              <div className="w-24 shrink-0 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">{formatInZone(`${day}T12:00:00Z`, "UTC", { weekday: "short", day: "numeric", month: "short" })}</div>
                {e.time}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium" dir="auto">
                    {e.title}
                  </span>
                  <Badge variant="outline">{CONTENT_TYPE_LABELS[e.contentType]}</Badge>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground" dir="auto">
                  {e.caption || e.angle}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {added ? (
          <Button asChild>
            <Link href={`/calendar?date=${result.startDate}`}>
              <CalendarDays className="h-4 w-4" /> Open calendar
            </Link>
          </Button>
        ) : (
          <Button onClick={addDrafts} disabled={!canWrite || busy || picked.length === 0}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />} Add {picked.length} as drafts
          </Button>
        )}
        <span className="text-xs text-muted-foreground">Drafts appear on the calendar. Nothing is published until approved and scheduled.</span>
      </div>
    </Card>
  );
}

// ───────────────────────────── Extras (slides, script, description) ─────────────────────────────

function ExtrasEditor({ extras, onChange }: { extras: PostExtras; onChange: (e: PostExtras) => void }) {
  const slides = extras.slides ?? [];
  const script = extras.script ?? [];
  return (
    <>
      {extras.productDescription !== undefined && (
        <div className="space-y-1.5">
          <Label htmlFor="f-desc">Product description</Label>
          <Textarea id="f-desc" dir="auto" rows={5} value={extras.productDescription} onChange={(e) => onChange({ ...extras, productDescription: e.target.value })} />
        </div>
      )}
      {slides.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Carousel slides</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={slides.length >= 10}
              onClick={() => onChange({ ...extras, slides: [...slides, { heading: "", body: "" }] })}
            >
              <Plus className="h-3.5 w-3.5" /> Slide
            </Button>
          </div>
          <ol className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {slides.map((s, i) => (
              <li key={i} className="space-y-1.5 rounded-xl border p-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold">{i + 1}</span>
                  <Input
                    aria-label={`Slide ${i + 1} heading`}
                    dir="auto"
                    className="h-8"
                    value={s.heading}
                    onChange={(e) => onChange({ ...extras, slides: slides.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)) })}
                  />
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove slide ${i + 1}`} onClick={() => onChange({ ...extras, slides: slides.filter((_, j) => j !== i) })}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <Textarea
                  aria-label={`Slide ${i + 1} text`}
                  dir="auto"
                  rows={2}
                  value={s.body}
                  onChange={(e) => onChange({ ...extras, slides: slides.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)) })}
                />
              </li>
            ))}
          </ol>
        </div>
      )}
      {script.length > 0 && (
        <div className="space-y-2">
          <span className="text-sm font-medium">
            Reel script · {script.reduce((n, s) => n + s.seconds, 0)}s
          </span>
          <ol className="space-y-2">
            {script.map((s, i) => (
              <li key={i} className="grid grid-cols-1 gap-2 rounded-xl border p-3 md:grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)]">
                <div className="text-xs">
                  <div className="font-semibold">{s.scene}</div>
                  <div className="text-muted-foreground">{s.seconds}s · {s.visual}</div>
                </div>
                <Textarea
                  aria-label={`Scene ${i + 1} voice-over`}
                  dir="auto"
                  rows={2}
                  value={s.voiceover}
                  onChange={(e) => onChange({ ...extras, script: script.map((x, j) => (j === i ? { ...x, voiceover: e.target.value } : x)) })}
                />
                <Input
                  aria-label={`Scene ${i + 1} on-screen text`}
                  dir="auto"
                  value={s.onScreenText}
                  onChange={(e) => onChange({ ...extras, script: script.map((x, j) => (j === i ? { ...x, onScreenText: e.target.value } : x)) })}
                />
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

function PreviewTabs({ brandName, post }: { brandName: string; post: ReturnType<typeof toPayload> }) {
  const [platform, setPlatform] = useState<PlatformValue>("INSTAGRAM");
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Preview</h3>
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
          {(["INSTAGRAM", "FACEBOOK"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatform(p)}
              aria-pressed={platform === p}
              className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs", platform === p ? "bg-white shadow-sm" : "text-muted-foreground")}
            >
              <PlatformIcon platform={p} className="h-3.5 w-3.5" /> {p === "INSTAGRAM" ? "Instagram" : "Facebook"}
            </button>
          ))}
        </div>
      </div>
      <PlatformPreview
        platform={platform}
        brandName={brandName}
        post={{ caption: post.caption, hashtags: post.hashtags.map((h) => h.replace(/^#+/, "")), platformCaptions: post.platformCaptions, mediaUrls: post.mediaUrls, contentType: post.contentType }}
      />
    </div>
  );
}

// ───────────────────────────── Library ─────────────────────────────

function Library({
  posts,
  counts,
  timeZone,
  onOpen,
  activeId,
}: {
  posts: PostDto[];
  counts: Partial<Record<PostStatus, number>>;
  timeZone: string;
  onOpen: (p: PostDto) => void;
  activeId: string | null;
}) {
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const f = LIBRARY_FILTERS.find((x) => x.key === filter)!;
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const shown = posts.filter(
    (p) => (f.statuses.length === 0 || f.statuses.includes(p.status)) && (!q || `${p.title} ${p.caption}`.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="flex flex-wrap gap-1.5">
          {LIBRARY_FILTERS.map((x) => {
            const n = x.statuses.length === 0 ? total : x.statuses.reduce((a, s) => a + (counts[s] ?? 0), 0);
            return (
              <button
                key={x.key}
                type="button"
                onClick={() => setFilter(x.key)}
                aria-pressed={filter === x.key}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition",
                  filter === x.key ? "border-slate-900 bg-slate-900 text-white" : "hover:bg-slate-50",
                  x.key === "failed" && n > 0 && filter !== x.key && "border-red-300 text-red-700",
                )}
              >
                {x.label} <span className="opacity-70">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="relative md:ml-auto md:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search posts" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search posts" className="pl-9" />
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No posts here yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {shown.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onOpen(p)}
                className={cn("flex w-full flex-col gap-1.5 p-3 text-left hover:bg-slate-50 sm:flex-row sm:items-center sm:gap-3", activeId === p.id && "bg-primary/5")}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.brandColor }} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium" dir="auto">
                    {p.title}
                  </div>
                  <div className="truncate text-xs text-muted-foreground" dir="auto">
                    {p.brandName} · {CONTENT_TYPE_LABELS[p.contentType]} · {p.caption.slice(0, 90) || "No caption"}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {p.aiGenerated && p.aiSimulated && <SimulatedBadge label="Simulated AI" />}
                  {p.aiWarnings.length > 0 && (
                    <Badge variant="warning" className="gap-1">
                      <AlertTriangle className="h-3 w-3" /> {p.aiWarnings.length}
                    </Badge>
                  )}
                  <span className="flex gap-0.5">
                    {[...new Set(p.publications.filter((x) => x.status !== "CANCELLED").map((x) => x.platform))].map((pl) => (
                      <PlatformIcon key={pl} platform={pl} className="h-3.5 w-3.5" />
                    ))}
                  </span>
                  <span className="w-32 text-right">{p.scheduledAt ? formatInZone(p.scheduledAt, timeZone, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : `Edited ${timeAgo(p.updatedAt)}`}</span>
                  <PostStatusBadge status={p.status} />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Showing the latest {posts.length} posts. Status colours: {Object.values(STATUS_META).map((m) => m.label).join(", ")}.
      </p>
    </Card>
  );
}
