"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Archive,
  ArchiveRestore,
  Bot,
  BookOpenText,
  Loader2,
  Package,
  Pencil,
  Plus,
  ScrollText,
  ShieldCheck,
  Store,
  Trash2,
} from "lucide-react";
import { BRAND_LANGUAGE_LABELS, BRAND_LANGUAGES, formatCurrency, KNOWLEDGE_TYPES } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ClientApiError } from "@/lib/client-api";
import { cn, timeAgo } from "@/lib/utils";
import type { ProductDto } from "@/lib/services/brands";

type BrandSummary = { id: string; name: string; primaryColor: string; isActive: boolean; productCount: number; accountCount: number };
type BrandProfile = {
  id: string;
  name: string;
  isActive: boolean;
  logoUrl: string | null;
  website: string | null;
  description: string | null;
  industry: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  voice: string | null;
  targetAudience: string | null;
  shippingPolicy: string | null;
  returnPolicy: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  defaultLanguage: string;
};
type KnowledgeEntry = { id: string; type: (typeof KNOWLEDGE_TYPES)[number]; title: string; content: string; tags: string[]; isActive: boolean; updatedAt: string };

const TYPE_LABELS: Record<KnowledgeEntry["type"], string> = {
  FAQ: "FAQ",
  POLICY: "Policy",
  PRODUCT_INFO: "Product info",
  VOICE_GUIDE: "Voice guide",
  OTHER: "Other",
};

/** Shows field-level validation messages from the API next to the form. */
function useFieldErrors() {
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  function capture(err: unknown) {
    if (err instanceof ClientApiError && err.details) {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(err.details)) if (v?.[0]) next[k] = v[0];
      setFieldErrors(next);
    }
    toast.error((err as Error).message);
  }
  return { fieldErrors, setFieldErrors, capture };
}

function FieldError({ message }: { message?: string }) {
  return message ? <p className="text-xs text-red-600">{message}</p> : null;
}

export function KnowledgeClient(props: {
  brands: BrandSummary[];
  brand: BrandProfile | null;
  products: ProductDto[];
  knowledge: KnowledgeEntry[];
  grounding: string;
  canEdit: boolean;
  defaultCurrency: string;
  initialTab: string;
}) {
  const [newBrandOpen, setNewBrandOpen] = useState(false);
  const { brand } = props;
  const activeBrands = props.brands.filter((b) => b.isActive);
  const archivedBrands = props.brands.filter((b) => !b.isActive);

  return (
    <div>
      <PageHeader
        title="Brand Knowledge"
        description="Everything AI agents are allowed to say about a brand: profile, voice, products with live prices and stock, FAQs and policies. Each brand's knowledge is kept strictly separate."
        actions={
          props.canEdit && (
            <Button onClick={() => setNewBrandOpen(true)}>
              <Plus /> New brand
            </Button>
          )
        }
      />

      {props.brands.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2">
          {activeBrands.map((b) => (
            <BrandPill key={b.id} brand={b} selected={b.id === brand?.id} />
          ))}
          {archivedBrands.length > 0 && <span className="ml-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Archived</span>}
          {archivedBrands.map((b) => (
            <BrandPill key={b.id} brand={b} selected={b.id === brand?.id} />
          ))}
        </div>
      )}

      {!brand ? (
        <Card className="flex flex-col items-center p-12 text-center">
          <Store className="h-8 w-8 text-muted-foreground" />
          <h2 className="mt-3 font-semibold">No brands yet</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Create your first brand to add products, policies and FAQs for your AI agents.</p>
          {props.canEdit && (
            <Button className="mt-5" onClick={() => setNewBrandOpen(true)}>
              <Plus /> New brand
            </Button>
          )}
        </Card>
      ) : (
        <>
          {!brand.isActive && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <span>
                <span className="font-medium">{brand.name} is archived.</span> It is hidden from brand selectors and AI agents do not use it.
              </span>
              {props.canEdit && <ArchiveButton brand={brand} />}
            </div>
          )}
          <Tabs defaultValue={props.initialTab}>
            <TabsList>
              <TabsTrigger value="profile">
                <Store /> Profile
              </TabsTrigger>
              <TabsTrigger value="products">
                <Package /> Products & inventory
                <span className="rounded-full bg-slate-200 px-1.5 text-[11px] tabular-nums">{props.products.filter((p) => p.isActive).length}</span>
              </TabsTrigger>
              <TabsTrigger value="faqs">
                <BookOpenText /> FAQs & policies
                <span className="rounded-full bg-slate-200 px-1.5 text-[11px] tabular-nums">{props.knowledge.length}</span>
              </TabsTrigger>
              <TabsTrigger value="ai">
                <Bot /> AI context
              </TabsTrigger>
            </TabsList>
            <TabsContent value="profile">
              <ProfileForm brand={brand} canEdit={props.canEdit} />
            </TabsContent>
            <TabsContent value="products">
              <ProductsTab brandId={brand.id} products={props.products} canEdit={props.canEdit} defaultCurrency={props.defaultCurrency} />
            </TabsContent>
            <TabsContent value="faqs">
              <FaqsTab brand={brand} entries={props.knowledge} canEdit={props.canEdit} />
            </TabsContent>
            <TabsContent value="ai">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" /> What AI agents receive for {brand.name}
                  </CardTitle>
                  <CardDescription>
                    This is the exact grounding text the content, support and sales agents get. It contains only this brand&apos;s data, live prices and stock. Where a
                    policy is missing, agents are told not to state one.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="max-h-[520px] overflow-auto whitespace-pre-wrap rounded-xl bg-navy-950 p-5 font-mono text-[12.5px] leading-relaxed text-slate-200">
                    {props.grounding}
                  </pre>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}

      <NewBrandDialog open={newBrandOpen} onOpenChange={setNewBrandOpen} />
    </div>
  );
}

function BrandPill({ brand, selected }: { brand: BrandSummary; selected: boolean }) {
  return (
    <Link
      href={`/knowledge?brand=${brand.id}`}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
        selected ? "border-slate-900 bg-slate-900 text-white" : "bg-white text-slate-700 hover:bg-slate-50",
        !brand.isActive && !selected && "border-dashed text-muted-foreground",
      )}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: brand.primaryColor }} />
      {brand.name}
      <span className={cn("text-xs tabular-nums", selected ? "text-slate-300" : "text-muted-foreground")}>
        {brand.productCount} products · {brand.accountCount} accounts
      </span>
    </Link>
  );
}

// ───────────────────────────── Profile ─────────────────────────────

const PROFILE_TEXT_FIELDS = ["name", "logoUrl", "website", "industry", "description", "voice", "targetAudience", "contactEmail", "contactPhone", "address"] as const;

function ProfileForm({ brand, canEdit }: { brand: BrandProfile; canEdit: boolean }) {
  const router = useRouter();
  const initial = Object.fromEntries(
    [...PROFILE_TEXT_FIELDS, "primaryColor", "secondaryColor", "accentColor", "defaultLanguage"].map((k) => [k, (brand[k as keyof BrandProfile] as string | null) ?? ""]),
  ) as Record<string, string>;
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, setFieldErrors, capture } = useFieldErrors();
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFieldErrors({});
    try {
      await apiFetch(`/api/v1/brands/${brand.id}`, { method: "PATCH", body: form });
      toast.success("Brand profile saved");
      router.refresh();
    } catch (err) {
      capture(err);
    } finally {
      setSaving(false);
    }
  }

  const text = (k: string, label: string, opts: { placeholder?: string; type?: string; hint?: string } = {}) => (
    <div className="space-y-2">
      <Label htmlFor={`b-${k}`}>{label}</Label>
      <Input id={`b-${k}`} type={opts.type} disabled={!canEdit} placeholder={opts.placeholder} value={form[k]} onChange={set(k)} />
      {opts.hint && <p className="text-xs text-muted-foreground">{opts.hint}</p>}
      <FieldError message={fieldErrors[k]} />
    </div>
  );
  const area = (k: string, label: string, hint: string, rows = 3) => (
    <div className="space-y-2 sm:col-span-2">
      <Label htmlFor={`b-${k}`}>{label}</Label>
      <Textarea id={`b-${k}`} rows={rows} disabled={!canEdit} value={form[k]} onChange={set(k)} />
      <p className="text-xs text-muted-foreground">{hint}</p>
      <FieldError message={fieldErrors[k]} />
    </div>
  );

  return (
    <form onSubmit={save} className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Brand profile</CardTitle>
          <CardDescription>Used by every AI agent for this brand.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text("name", "Brand name")}
          {text("industry", "Industry", { placeholder: "e.g. Organic skincare" })}
          {text("website", "Website", { placeholder: "https://" })}
          <div className="space-y-2">
            <Label htmlFor="b-lang">Default content language</Label>
            <NativeSelect id="b-lang" disabled={!canEdit} value={form.defaultLanguage} onChange={set("defaultLanguage")}>
              {BRAND_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {BRAND_LANGUAGE_LABELS[l]}
                </option>
              ))}
            </NativeSelect>
          </div>
          {area("description", "Business description", "What the business sells and what makes it different.")}
          {area("voice", "Brand voice", "Tone and style rules, e.g. “warm, clear, no slang, never pushy”.")}
          {area("targetAudience", "Target audience", "Who the brand speaks to.", 2)}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Logo & colours</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-slate-50">
                {form.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- user-supplied external logo URL
                  <img src={form.logoUrl} alt="" className="h-full w-full object-contain" />
                ) : (
                  <span className="text-lg font-semibold" style={{ color: form.primaryColor }}>
                    {form.name.slice(0, 1)}
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">{text("logoUrl", "Logo URL", { placeholder: "https://…/logo.png" })}</div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  ["primaryColor", "Primary"],
                  ["secondaryColor", "Secondary"],
                  ["accentColor", "Accent"],
                ] as const
              ).map(([k, label]) => (
                <div key={k} className="space-y-1.5">
                  <Label htmlFor={`c-${k}`} className="text-xs">
                    {label}
                  </Label>
                  <div className="flex items-center gap-1.5 rounded-lg border bg-white p-1">
                    <input
                      id={`c-${k}`}
                      type="color"
                      disabled={!canEdit}
                      value={/^#[0-9a-fA-F]{6}$/.test(form[k]!) ? form[k] : "#000000"}
                      onChange={set(k)}
                      className="h-7 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <input
                      aria-label={`${label} colour hex`}
                      disabled={!canEdit}
                      value={form[k]}
                      onChange={set(k)}
                      className="w-full min-w-0 bg-transparent font-mono text-xs uppercase outline-none"
                    />
                  </div>
                  <FieldError message={fieldErrors[k]} />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Contact information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {text("contactEmail", "Email", { type: "email" })}
            {text("contactPhone", "Phone / WhatsApp")}
            {text("address", "Address")}
          </CardContent>
        </Card>
        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ArchiveButton brand={brand} />
            <Button type="submit" disabled={saving || !dirty}>
              {saving && <Loader2 className="animate-spin" />} Save profile
            </Button>
          </div>
        )}
      </div>
    </form>
  );
}

function ArchiveButton({ brand }: { brand: BrandProfile }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const archiving = brand.isActive;

  async function go() {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/brands/${brand.id}`, { method: "PATCH", body: { isActive: !archiving } });
      toast.success(archiving ? `${brand.name} archived` : `${brand.name} restored`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" className={archiving ? "text-red-600 hover:bg-red-50 hover:text-red-700" : ""} onClick={() => (archiving ? setOpen(true) : go())} disabled={busy}>
        {archiving ? <Archive /> : <ArchiveRestore />} {archiving ? "Archive brand" : "Restore brand"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Archive {brand.name}?</DialogTitle>
          <DialogDescription>
            The brand disappears from the brand selector and AI agents stop using it. Its products, posts, leads and connected accounts are kept and come back if you
            restore it.
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={go} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Archive
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewBrandDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const empty = { name: "", industry: "", website: "", defaultLanguage: "en", primaryColor: "#4F46E5" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const { fieldErrors, setFieldErrors, capture } = useFieldErrors();

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFieldErrors({});
    try {
      const { brand } = await apiFetch<{ brand: { id: string; name: string } }>("/api/v1/brands", { method: "POST", body: form });
      toast.success(`${brand.name} created. Add its products and policies next.`);
      onOpenChange(false);
      setForm(empty);
      router.push(`/knowledge?brand=${brand.id}`);
      router.refresh();
    } catch (err) {
      capture(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>New brand</DialogTitle>
        <DialogDescription>You can fill in voice, policies and products after creating it.</DialogDescription>
        <form onSubmit={create} className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="nb-name">Brand name</Label>
            <Input id="nb-name" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="nb-ind">Industry</Label>
            <Input id="nb-ind" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="nb-lang">Content language</Label>
            <NativeSelect id="nb-lang" value={form.defaultLanguage} onChange={(e) => setForm({ ...form, defaultLanguage: e.target.value })}>
              {BRAND_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {BRAND_LANGUAGE_LABELS[l]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="nb-web">Website</Label>
            <Input id="nb-web" placeholder="https://" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
            <FieldError message={fieldErrors.website} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || form.name.trim().length < 2}>
              {busy && <Loader2 className="animate-spin" />} Create brand
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────────── Products ─────────────────────────────

function ProductsTab({ brandId, products, canEdit, defaultCurrency }: { brandId: string; products: ProductDto[]; canEdit: boolean; defaultCurrency: string }) {
  const [editing, setEditing] = useState<ProductDto | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const visible = products.filter((p) => showArchived || p.isActive);
  const archivedCount = products.filter((p) => !p.isActive).length;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Products & inventory</CardTitle>
          <CardDescription>AI agents quote these prices and stock levels exactly and never invent discounts.</CardDescription>
        </div>
        <div className="flex items-center gap-3">
          {archivedCount > 0 && (
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Switch label="Show archived products" checked={showArchived} onCheckedChange={setShowArchived} /> Show archived ({archivedCount})
            </label>
          )}
          {canEdit && (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus /> Add product
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        {visible.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-muted-foreground">No products yet. Agents will not quote any prices until you add them.</p>
        ) : (
          <Table className="min-w-[620px]">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Product</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Stock</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Updated</TableHead>
                {canEdit && <TableHead className="pr-6" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((p) => (
                <TableRow key={p.id} className={cn(!p.isActive && "opacity-60")}>
                  <TableCell className="pl-6">
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{p.sku}</div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(p.price, p.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.stockQuantity.toLocaleString()}</TableCell>
                  <TableCell>
                    {!p.isActive ? (
                      <Badge variant="secondary">Archived</Badge>
                    ) : p.stockState === "out" ? (
                      <Badge variant="danger">Out of stock</Badge>
                    ) : p.stockState === "low" ? (
                      <Badge variant="warning">Low stock</Badge>
                    ) : (
                      <Badge variant="success">In stock</Badge>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{timeAgo(p.updatedAt)}</TableCell>
                  {canEdit && (
                    <TableCell className="pr-6 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>
                        <Pencil /> Edit
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {editing && (
        <ProductDialog brandId={brandId} product={editing === "new" ? null : editing} defaultCurrency={defaultCurrency} onClose={() => setEditing(null)} />
      )}
    </Card>
  );
}

function ProductDialog({ brandId, product, defaultCurrency, onClose }: { brandId: string; product: ProductDto | null; defaultCurrency: string; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: product?.name ?? "",
    sku: product?.sku ?? "",
    price: product ? String(product.price) : "",
    currency: product?.currency ?? defaultCurrency,
    stockQuantity: product ? String(product.stockQuantity) : "0",
    lowStockThreshold: product ? String(product.lowStockThreshold) : "5",
    productUrl: product?.productUrl ?? "",
    imageUrl: product?.imageUrl ?? "",
    description: product?.description ?? "",
  });
  const [busy, setBusy] = useState(false);
  const { fieldErrors, setFieldErrors, capture } = useFieldErrors();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(body: Record<string, unknown>, success: string) {
    setBusy(true);
    setFieldErrors({});
    try {
      if (product) await apiFetch(`/api/v1/products/${product.id}`, { method: "PATCH", body });
      else await apiFetch(`/api/v1/brands/${brandId}/products`, { method: "POST", body });
      toast.success(success);
      onClose();
      router.refresh();
    } catch (err) {
      capture(err);
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-2">
      <Label htmlFor={`p-${k}`}>{label}</Label>
      <Input id={`p-${k}`} value={form[k]} onChange={set(k)} {...props} />
      <FieldError message={fieldErrors[k]} />
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogTitle>{product ? `Edit ${product.name}` : "Add product"}</DialogTitle>
        <DialogDescription>Price and stock changes are recorded in the audit log.</DialogDescription>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(form, product ? "Product updated" : "Product added");
          }}
          className="mt-5 grid gap-4 sm:grid-cols-2"
        >
          <div className="sm:col-span-2">{field("name", "Product name", { autoFocus: true })}</div>
          {field("sku", "SKU", { className: "font-mono uppercase" })}
          <div className="grid grid-cols-[1fr_84px] gap-2">
            {field("price", "Price", { type: "number", min: 0, step: "0.01", inputMode: "decimal" })}
            {field("currency", "Currency", { maxLength: 3, className: "uppercase" })}
          </div>
          {field("stockQuantity", "Stock on hand", { type: "number", min: 0, step: 1 })}
          {field("lowStockThreshold", "Low-stock warning at", { type: "number", min: 0, step: 1 })}
          <div className="sm:col-span-2">{field("productUrl", "Official product / checkout link", { placeholder: "https://" })}</div>
          <div className="sm:col-span-2">{field("imageUrl", "Image URL", { placeholder: "https://" })}</div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="p-desc">Description</Label>
            <Textarea id="p-desc" rows={3} value={form.description} onChange={set("description")} />
            <FieldError message={fieldErrors.description} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
            <div>
              {product && (
                <Button
                  type="button"
                  variant="ghost"
                  className={product.isActive ? "text-red-600 hover:bg-red-50 hover:text-red-700" : ""}
                  disabled={busy}
                  onClick={() => submit({ isActive: !product.isActive }, product.isActive ? "Product archived" : "Product restored")}
                >
                  {product.isActive ? <Archive /> : <ArchiveRestore />} {product.isActive ? "Archive" : "Restore"}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} {product ? "Save" : "Add product"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────────── FAQs & policies ─────────────────────────────

function FaqsTab({ brand, entries, canEdit }: { brand: BrandProfile; entries: KnowledgeEntry[]; canEdit: boolean }) {
  const [editing, setEditing] = useState<KnowledgeEntry | "new" | null>(null);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <PoliciesCard brand={brand} canEdit={canEdit} />
      <Card className="lg:col-span-3">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>FAQs & knowledge</CardTitle>
            <CardDescription>Approved answers agents may use. Inactive entries are ignored.</CardDescription>
          </div>
          {canEdit && (
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus /> Add entry
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No entries yet. Start with the questions customers ask most.</p>
          ) : (
            <ul className="divide-y">
              {entries.map((k) => (
                <li key={k.id} className={cn("flex gap-3 py-3.5 first:pt-0 last:pb-0", !k.isActive && "opacity-60")}>
                  <ScrollText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{k.title}</span>
                      <Badge variant="outline">{TYPE_LABELS[k.type]}</Badge>
                      {!k.isActive && <Badge variant="secondary">Inactive</Badge>}
                    </div>
                    <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-slate-600">{k.content}</p>
                    {k.tags.length > 0 && <div className="mt-1.5 text-xs text-muted-foreground">{k.tags.map((t) => `#${t}`).join(" ")}</div>}
                  </div>
                  {canEdit && (
                    <Button variant="ghost" size="icon" aria-label={`Edit ${k.title}`} onClick={() => setEditing(k)}>
                      <Pencil />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {editing && <KnowledgeDialog brandId={brand.id} entry={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PoliciesCard({ brand, canEdit }: { brand: BrandProfile; canEdit: boolean }) {
  const router = useRouter();
  const initial = { shippingPolicy: brand.shippingPolicy ?? "", returnPolicy: brand.returnPolicy ?? "" };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const dirty = form.shippingPolicy !== initial.shippingPolicy || form.returnPolicy !== initial.returnPolicy;

  async function save() {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/brands/${brand.id}`, { method: "PATCH", body: form });
      toast.success("Policies saved");
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Shipping & returns</CardTitle>
        <CardDescription>Left empty, agents say they will check with the team instead of guessing.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="pol-ship">Shipping policy</Label>
          <Textarea id="pol-ship" rows={5} disabled={!canEdit} value={form.shippingPolicy} onChange={(e) => setForm({ ...form, shippingPolicy: e.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="pol-ret">Return policy</Label>
          <Textarea id="pol-ret" rows={5} disabled={!canEdit} value={form.returnPolicy} onChange={(e) => setForm({ ...form, returnPolicy: e.target.value })} />
        </div>
        {canEdit && (
          <Button onClick={save} disabled={busy || !dirty}>
            {busy && <Loader2 className="animate-spin" />} Save policies
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function KnowledgeDialog({ brandId, entry, onClose }: { brandId: string; entry: KnowledgeEntry | null; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState({
    type: entry?.type ?? ("FAQ" as KnowledgeEntry["type"]),
    title: entry?.title ?? "",
    content: entry?.content ?? "",
    tags: entry?.tags.join(", ") ?? "",
    isActive: entry?.isActive ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { fieldErrors, setFieldErrors, capture } = useFieldErrors();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFieldErrors({});
    const body = {
      ...form,
      tags: form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    };
    try {
      if (entry) await apiFetch(`/api/v1/knowledge/${entry.id}`, { method: "PATCH", body });
      else await apiFetch(`/api/v1/brands/${brandId}/knowledge`, { method: "POST", body });
      toast.success(entry ? "Entry updated" : "Entry added");
      onClose();
      router.refresh();
    } catch (err) {
      capture(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!entry) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/knowledge/${entry.id}`, { method: "DELETE" });
      toast.success("Entry deleted");
      onClose();
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogTitle>{entry ? "Edit knowledge entry" : "Add knowledge entry"}</DialogTitle>
        <DialogDescription>Write it the way you want agents to answer. Agents never go beyond what is written here.</DialogDescription>
        <form onSubmit={save} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="k-type">Type</Label>
              <NativeSelect id="k-type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as KnowledgeEntry["type"] })}>
                {KNOWLEDGE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="k-title">{form.type === "FAQ" ? "Question" : "Title"}</Label>
              <Input id="k-title" autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              <FieldError message={fieldErrors.title} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="k-content">{form.type === "FAQ" ? "Answer" : "Content"}</Label>
            <Textarea id="k-content" rows={6} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
            <FieldError message={fieldErrors.content} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="k-tags">Tags</Label>
            <Input id="k-tags" placeholder="delivery, payment" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
            <FieldError message={fieldErrors.tags} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch label="Entry active" checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} /> Active — agents may use this entry
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div>
              {entry &&
                (confirmDelete ? (
                  <Button type="button" variant="destructive" size="sm" onClick={remove} disabled={busy}>
                    Confirm delete
                  </Button>
                ) : (
                  <Button type="button" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setConfirmDelete(true)}>
                    <Trash2 /> Delete
                  </Button>
                ))}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} {entry ? "Save" : "Add entry"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
