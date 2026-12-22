"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronsUpDown, Layers, Loader2, Users2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PlatformIcon } from "@/components/platform-icon";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

interface Brand {
  id: string;
  name: string;
  primaryColor: string;
  industry: string | null;
}
interface Account {
  id: string;
  brandId: string;
  platform: "INSTAGRAM" | "FACEBOOK";
  name: string;
  status: string;
  isMock: boolean;
}

export function ContextSelectors({
  brands,
  accounts,
  selectedBrandId,
  selectedAccountId,
}: {
  brands: Brand[];
  accounts: Account[];
  selectedBrandId: string | null;
  selectedAccountId: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const brand = brands.find((b) => b.id === selectedBrandId) ?? null;
  const visibleAccounts = brand ? accounts.filter((a) => a.brandId === brand.id) : accounts;
  const account = accounts.find((a) => a.id === selectedAccountId) ?? null;

  async function update(body: { brandId?: string | null; socialAccountId?: string | null }) {
    try {
      await apiFetch("/api/v1/context", { method: "POST", body });
      startTransition(() => router.refresh());
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const triggerCls =
    "flex h-9 items-center gap-2 rounded-lg border border-border bg-white pl-2.5 pr-2 text-sm shadow-sm transition hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger className={cn(triggerCls, "min-w-0 max-w-[220px]")} aria-label="Select brand">
          {brand ? (
            <span className="h-5 w-5 shrink-0 rounded-md" style={{ background: brand.primaryColor }} />
          ) : (
            <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-medium">{brand?.name ?? "All brands"}</span>
          {pending ? (
            <Loader2 className="ml-auto h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <ChevronsUpDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Brand</DropdownMenuLabel>
          <DropdownMenuCheckItem checked={!brand} onSelect={() => update({ brandId: null })}>
            <Layers className="text-muted-foreground" /> All brands
          </DropdownMenuCheckItem>
          <DropdownMenuSeparator />
          {brands.map((b) => (
            <DropdownMenuCheckItem key={b.id} checked={b.id === brand?.id} onSelect={() => update({ brandId: b.id })}>
              <span className="h-4 w-4 shrink-0 rounded" style={{ background: b.primaryColor }} />
              <span className="min-w-0">
                <span className="block truncate">{b.name}</span>
                {b.industry && <span className="block truncate text-[11px] text-muted-foreground">{b.industry}</span>}
              </span>
            </DropdownMenuCheckItem>
          ))}
          {brands.length === 0 && <div className="px-2.5 py-2 text-sm text-muted-foreground">No brands yet</div>}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger className={cn(triggerCls, "hidden min-w-0 max-w-[220px] md:flex")} aria-label="Select social account">
          {account ? <PlatformIcon platform={account.platform} /> : <Users2 className="h-4 w-4 shrink-0 text-muted-foreground" />}
          <span className="truncate font-medium">{account?.name ?? "All accounts"}</span>
          <ChevronsUpDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Social account</DropdownMenuLabel>
          <DropdownMenuCheckItem checked={!account} onSelect={() => update({ socialAccountId: null })}>
            <Users2 className="text-muted-foreground" /> All accounts
          </DropdownMenuCheckItem>
          <DropdownMenuSeparator />
          {visibleAccounts.map((a) => (
            <DropdownMenuCheckItem key={a.id} checked={a.id === account?.id} onSelect={() => update({ socialAccountId: a.id })}>
              <PlatformIcon platform={a.platform} />
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              {a.status !== "CONNECTED" && <span className="text-[10px] font-medium uppercase text-red-600">{a.status.toLowerCase()}</span>}
            </DropdownMenuCheckItem>
          ))}
          {visibleAccounts.length === 0 && <div className="px-2.5 py-2 text-sm text-muted-foreground">No connected accounts</div>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
