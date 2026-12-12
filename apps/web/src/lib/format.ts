import type { UserRole } from "@/types/api";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatBusinessDate(isoDate: string): string {
  const dayPart = isoDate.slice(0, 10);
  const match = dayPart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = MONTHS[monthIdx];
  if (!month || !Number.isFinite(day)) return isoDate;
  return `${day} ${month} ${year}`;
}

export function formatShortDate(isoDate: string): string {
  const dayPart = isoDate.slice(0, 10);
  const match = dayPart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = MONTHS[monthIdx];
  if (!month || !Number.isFinite(day)) return isoDate;
  return `${String(day).padStart(2, "0")} ${month}`;
}

export function formatDateTime(isoDateTime: string | null | undefined): string {
  if (!isoDateTime) return "–";
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return isoDateTime;
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = MONTHS[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  const hours = String(d.getUTCHours()).padStart(2, "0");
  const mins = String(d.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hours}:${mins} UTC`;
}

export function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case "admin":
      return "Administrator";
    case "inventory_manager":
      return "Inventory manager";
    case "purchasing_staff":
      return "Purchasing staff";
  }
}

export function canManageForecasts(role: UserRole | null | undefined): boolean {
  return role === "admin" || role === "inventory_manager";
}

export function canManageOrders(role: UserRole | null | undefined): boolean {
  return role === "admin" || role === "purchasing_staff";
}

export function formatPoNumber(id: number): string {
  return `PO-${String(id).padStart(6, "0")}`;
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const fromDate = new Date(`${fromIso.slice(0, 10)}T00:00:00.000Z`);
  const toDate = new Date(`${toIso.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    return 0;
  }
  return Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000);
}

export function formatDaysUntil(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "in 1 day";
  if (days > 1) return `in ${days} days`;
  if (days === -1) return "1 day overdue";
  return `${Math.abs(days)} days overdue`;
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) {
    return "–";
  }
  return `${(ratio * 100).toFixed(1)}%`;
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const dayPart = isoDate.slice(0, 10);
  const d = new Date(`${dayPart}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return dayPart;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

const FAMILY_LABELS: Record<string, string> = {
  EGGS: "Eggs",
  "BREAD/BAKERY": "Bread and bakery",
  DAIRY: "Dairy",
  DELI: "Deli",
  POULTRY: "Poultry",
};

export function familyLabel(family: string): string {
  const trimmed = family.trim();
  if (!trimmed) return "";
  const mapped = FAMILY_LABELS[trimmed.toUpperCase()];
  if (mapped) return mapped;
  const lower = trimmed.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function productLabel(product: {
  name: string;
  sku: string;
  category?: string;
  family?: string;
}): string {
  const name = product.name.trim();
  const sku = product.sku.trim();
  if (!name || !sku) return product.name;
  const cat = product.category ?? product.family;

  const suffix = ` ${sku}`;
  if (name.endsWith(suffix)) {
    const prefix = name.slice(0, name.length - suffix.length).trim();
    const isCategoryMatch =
      cat !== undefined && prefix.toUpperCase() === cat.trim().toUpperCase();
    const isUppercaseFamilyPrefix =
      prefix.length > 0 && prefix === prefix.toUpperCase();

    if (isCategoryMatch || isUppercaseFamilyPrefix) {
      return `${familyLabel(prefix)} item ${sku}`;
    }
  }

  return product.name;
}

export function isSkuInProductLabel(product: {
  name: string;
  sku: string;
  category?: string;
  family?: string;
}): boolean {
  const sku = product.sku.trim();
  if (!sku) return false;
  return productLabel(product).includes(sku);
}

export function productTableParts(product: {
  name: string;
  sku: string;
  category?: string;
  family?: string;
}): { title: string; subtitle: string } {
  const name = product.name.trim();
  const sku = product.sku.trim();
  const cat = product.category ?? product.family ?? "";
  const subtitle = familyLabel(cat);

  if (name && sku) {
    const suffix = ` ${sku}`;
    if (name.endsWith(suffix)) {
      const prefix = name.slice(0, name.length - suffix.length).trim();
      const isCategoryMatch =
        cat !== "" && prefix.toUpperCase() === cat.trim().toUpperCase();
      const isUppercaseFamilyPrefix =
        prefix.length > 0 && prefix === prefix.toUpperCase();
      if (isCategoryMatch || isUppercaseFamilyPrefix) {
        return { title: `Item ${sku}`, subtitle };
      }
    }
  }

  return { title: product.name, subtitle };
}

export function storeLabel(store: {
  name: string;
  code?: string;
  city?: string | null;
}): string {
  const name = store.name.trim();
  const city = store.city?.trim() ?? "";
  if (city && !name.toLowerCase().includes(`(${city.toLowerCase()})`)) {
    return `${name} (${city})`;
  }
  return name;
}

export function storeShortLabel(store: { name: string }): string {
  return store.name.trim().replace(/\s*\([^)]*\)\s*$/, "");
}

