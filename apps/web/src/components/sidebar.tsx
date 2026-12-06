import Link from 'next/link';

const navItems = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/products', label: 'Products' },
  { href: '/inventory', label: 'Inventory' },
  { href: '/forecasts', label: 'Forecasts' },
  { href: '/recommendations', label: 'Recommendations' },
  { href: '/purchase-orders', label: 'Purchase Orders' },
];

export function Sidebar() {
  return (
    <aside className="w-60 shrink-0 border-r bg-zinc-50 p-4 dark:bg-zinc-950">
      <div className="mb-6 text-lg font-semibold">Fresh Inventory</div>
      <nav className="flex flex-col gap-1">
        {navItems.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="rounded-md px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
