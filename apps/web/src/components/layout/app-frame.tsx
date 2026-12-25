"use client";

import * as React from "react";
import {
  AppShell,
  type AppNavGroup,
  type AppNavItem,
} from "@/components/layout/app-shell";
import {
  SessionProvider,
  useSession,
} from "@/components/layout/session-provider";
import { Button } from "@/components/ui/button";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorNotice } from "@/components/shared/error-notice";
import { formatRoleLabel } from "@/lib/format";

const CORE_NAV_ITEMS: AppNavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/forecasts", label: "Forecasts" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/purchase-orders", label: "Purchase orders" },
  { href: "/inventory", label: "Inventory" },
];

const ADMIN_NAV_ITEMS: AppNavItem[] = [
  { href: "/admin/products", label: "Products" },
  { href: "/admin/stores", label: "Stores" },
  { href: "/admin/users", label: "Users" },
];

function AuthenticatedShell({ children }: { children: React.ReactNode }) {
  const { user, businessDateFormatted, error, canAct, isAdmin, refreshSession, signOut } =
    useSession();

  const navGroups: AppNavGroup[] = React.useMemo(() => {
    const primaryItems: AppNavItem[] = canAct
      ? [...CORE_NAV_ITEMS, { href: "/reports", label: "Reports" }]
      : CORE_NAV_ITEMS;
    const groups: AppNavGroup[] = [{ items: primaryItems }];
    if (isAdmin) {
      groups.push({ label: "Admin", items: ADMIN_NAV_ITEMS });
    }
    return groups;
  }, [canAct, isAdmin]);

  const roleLabel = user ? formatRoleLabel(user.role) : "";
  const showSeparateRole =
    user !== null &&
    user.name.trim().toLowerCase() !== roleLabel.trim().toLowerCase();

  return (
    <AppShell
      navGroups={navGroups}
      businessDate={businessDateFormatted}
      topBarRight={
        user ? (
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-[length:var(--text-compact)] text-ink">
              <span className="font-medium">{user.name}</span>
              {showSeparateRole ? (
                <span className="text-muted">{roleLabel}</span>
              ) : null}
            </div>
            <Button variant="quiet" size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        ) : null
      }
    >
      {error ? (
        <div className="mb-6 max-w-[960px]">
          <ErrorNotice
            title="Could not verify session"
            detail={error}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refreshSession()}
              >
                Retry
              </Button>
            }
          />
        </div>
      ) : null}
      {children}
    </AppShell>
  );
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <TooltipProvider>
        <SessionProvider>
          <AuthenticatedShell>{children}</AuthenticatedShell>
        </SessionProvider>
      </TooltipProvider>
    </ToastProvider>
  );
}
