"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, Settings, ShieldCheck, UserCircle2 } from "lucide-react";
import { ROLE_LABELS, type Role } from "@aimh/shared";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiFetch } from "@/lib/client-api";
import { initials } from "@/lib/utils";

export function UserMenu({ name, email, role }: { name: string; email: string; role: Role }) {
  const router = useRouter();

  async function signOut() {
    await apiFetch("/api/v1/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2.5 rounded-full p-0.5 pr-1 transition hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:pr-2.5">
        <Avatar className="h-8 w-8">
          <AvatarFallback className="bg-gradient-to-br from-indigo-500 to-violet-500 text-white">{initials(name)}</AvatarFallback>
        </Avatar>
        <span className="hidden text-left leading-tight lg:block">
          <span className="block text-[13px] font-medium">{name}</span>
          <span className="block text-[11px] text-muted-foreground">{ROLE_LABELS[role]}</span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2.5 py-2">
          <div className="text-sm font-medium">{name}</div>
          <div className="truncate text-xs text-muted-foreground">{email}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings?tab=profile">
            <UserCircle2 /> Profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/settings?tab=security">
            <ShieldCheck /> Security
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut} className="text-red-600 focus:bg-red-50 focus:text-red-700">
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
