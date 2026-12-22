"use client";

import { useState } from "react";
import { Menu } from "lucide-react";
import type { Role } from "@aimh/shared";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { ContextSelectors } from "./context-selectors";
import { NotificationBell } from "./notification-bell";
import { Sidebar } from "./sidebar";
import { UserMenu } from "./user-menu";

export interface AppShellProps {
  user: { name: string; email: string; role: Role };
  organizationName: string;
  metaMode: "mock" | "live";
  counts: { inbox: number; approvals: number; followUps: number; notifications: number };
  workspace: React.ComponentProps<typeof ContextSelectors>;
  children: React.ReactNode;
}

export function AppShell({ user, organizationName, metaMode, counts, workspace, children }: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarProps = { role: user.role, organizationName, metaMode, counts };

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 lg:block">
        <Sidebar {...sidebarProps} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 border-none p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Sidebar {...sidebarProps} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border/70 bg-white/80 px-4 backdrop-blur-xl sm:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="-ml-1 rounded-lg p-2 text-muted-foreground hover:bg-secondary lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>

          <ContextSelectors {...workspace} />

          <div className="ml-auto flex items-center gap-1.5">
            <NotificationBell unread={counts.notifications} approvals={counts.approvals} />
            <div className="mx-1.5 h-6 w-px bg-border" />
            <UserMenu {...user} />
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
