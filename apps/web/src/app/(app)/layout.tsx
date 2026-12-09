import { AppShell, type AppNavItem } from "@/components/layout/app-shell";

const DEFAULT_NAV_ITEMS: AppNavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/products", label: "Products" },
  { href: "/inventory", label: "Inventory" },
  { href: "/forecasts", label: "Forecasts" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/purchase-orders", label: "Purchase orders" },
];

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AppShell navItems={DEFAULT_NAV_ITEMS}>{children}</AppShell>;
}
