"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface AppNavItem {
  href: string;
  label: string;
}

interface AppShellProps {
  navItems: AppNavItem[];
  activeHref?: string;
  businessDate?: string;
  topBarRight?: React.ReactNode;
  children: React.ReactNode;
}

function AppShell({
  navItems,
  activeHref,
  businessDate = "18 Jul 2017",
  topBarRight,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const currentHref = activeHref ?? pathname;

  return (
    <div
      data-slot="app-shell"
      className="flex min-h-screen w-full bg-page text-ink"
    >
      <aside className="w-[var(--sidebar-width)] shrink-0 border-r border-line bg-paper">
        <div className="flex h-[var(--topbar-height)] items-center border-b border-line px-5">
          <span className="text-base font-semibold tracking-tight text-ink">
            Fresh Inventory
          </span>
        </div>
        <nav aria-label="Primary navigation" className="flex flex-col py-3">
          {navItems.map((item) => {
            const isActive =
              currentHref === item.href ||
              (item.href !== "/" && currentHref?.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex min-h-9 items-center border-l-[3px] px-4 py-2 text-sm transition-colors outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-[-2px]",
                  isActive
                    ? "border-l-kale bg-kale-soft font-medium text-ink"
                    : "border-l-transparent font-normal text-muted hover:bg-row-hover hover:text-ink"
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[var(--topbar-height)] shrink-0 items-center justify-between border-b border-line bg-paper px-6">
          <div className="text-[length:var(--text-compact)] text-muted">
            Business date: <span className="font-medium text-ink">{businessDate}</span>
          </div>
          {topBarRight ? (
            <div className="flex items-center gap-3">{topBarRight}</div>
          ) : null}
        </header>

        <main className="min-w-0 flex-1 bg-page px-6 py-6 text-left">
          {children}
        </main>
      </div>
    </div>
  );
}

export { AppShell, type AppNavItem, type AppShellProps };
