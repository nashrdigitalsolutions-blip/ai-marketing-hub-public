"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FlaskConical, Zap } from "lucide-react";
import { hasPermission, type Role } from "@aimh/shared";
import { BUILT_THROUGH_PHASE, NAV_SECTIONS } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export interface SidebarProps {
  role: Role;
  organizationName: string;
  metaMode: "mock" | "live";
  counts: { inbox: number; approvals: number; followUps?: number };
  onNavigate?: () => void;
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-400 shadow-lg shadow-indigo-500/30">
        <Zap className="h-[18px] w-[18px] text-white" strokeWidth={2.5} />
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tracking-tight text-white">AI Marketing Hub</div>
          <div className="text-[11px] text-slate-400">Multi-brand automation</div>
        </div>
      )}
    </div>
  );
}

export function Sidebar({ role, organizationName, metaMode, counts, onNavigate }: SidebarProps) {
  const pathname = usePathname();

  return (
    <div className="flex h-full flex-col bg-navy-900 text-slate-300">
      <div className="flex h-16 items-center px-5">
        <Logo />
      </div>

      <nav className="scrollbar-thin flex-1 space-y-6 overflow-y-auto px-3 pb-6 pt-2" aria-label="Main navigation">
        {NAV_SECTIONS.map((section) => {
          const items = section.items.filter((i) => hasPermission(role, i.permission));
          if (!items.length) return null;
          return (
            <div key={section.label}>
              <div className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                {section.label}
              </div>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  const badge = item.href === "/inbox" ? counts.inbox : item.href === "/approvals" ? counts.approvals : item.href === "/leads" ? (counts.followUps ?? 0) : 0;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-all duration-150",
                          active
                            ? "bg-white/[0.08] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                            : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100",
                        )}
                      >
                        {active && <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-indigo-400" />}
                        <item.icon
                          className={cn("h-[18px] w-[18px] shrink-0 transition-colors", active ? "text-indigo-300" : "text-slate-500 group-hover:text-slate-300")}
                        />
                        <span className="flex-1 truncate">{item.title}</span>
                        {badge > 0 ? (
                          <span className="rounded-full bg-indigo-500/90 px-1.5 py-px text-[10.5px] font-semibold text-white">{badge}</span>
                        ) : item.phase > BUILT_THROUGH_PHASE ? (
                          <span className="rounded px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide text-slate-500 ring-1 ring-inset ring-white/10">
                            P{item.phase}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-white/[0.06] p-4">
        {metaMode === "mock" && (
          <div className="flex items-start gap-2.5 rounded-lg bg-amber-400/10 px-3 py-2.5 ring-1 ring-inset ring-amber-400/20">
            <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div className="text-[11.5px] leading-snug text-amber-100/90">
              <span className="font-semibold text-amber-200">Mock Social API mode.</span> Social data is simulated.
            </div>
          </div>
        )}
        <div className="flex items-center gap-2.5 rounded-lg px-1">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.06] text-xs font-semibold text-slate-200">
            {organizationName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[13px] font-medium text-slate-200">{organizationName}</div>
            <div className="text-[11px] text-slate-500">Workspace</div>
          </div>
        </div>
      </div>
    </div>
  );
}
