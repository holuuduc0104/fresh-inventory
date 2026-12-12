import { describe, expect, it } from "vitest";
import {
  canManageOrders,
  diffDaysIso,
  familyLabel,
  formatDaysUntil,
  formatPercent,
  formatPoNumber,
  isSkuInProductLabel,
  productLabel,
  productTableParts,
  storeLabel,
  storeShortLabel,
} from "@/lib/format";

describe("familyLabel", () => {
  it("maps known product families to sentence-case labels", () => {
    expect(familyLabel("EGGS")).toBe("Eggs");
    expect(familyLabel("BREAD/BAKERY")).toBe("Bread and bakery");
    expect(familyLabel("DAIRY")).toBe("Dairy");
    expect(familyLabel("DELI")).toBe("Deli");
    expect(familyLabel("POULTRY")).toBe("Poultry");
  });

  it("handles lowercase or whitespace variants and unknown values in sentence case", () => {
    expect(familyLabel(" dairy ")).toBe("Dairy");
    expect(familyLabel("FRESH PRODUCE")).toBe("Fresh produce");
    expect(familyLabel("")).toBe("");
  });
});

describe("productLabel", () => {
  it("formats generated <FAMILY> <SKU> names as <Family> item <SKU>", () => {
    expect(
      productLabel({ name: "DAIRY 123347", sku: "123347", category: "DAIRY" })
    ).toBe("Dairy item 123347");
    expect(
      productLabel({
        name: "BREAD/BAKERY 103665",
        sku: "103665",
        category: "BREAD/BAKERY",
      })
    ).toBe("Bread and bakery item 103665");
    expect(productLabel({ name: "EGGS 127547", sku: "127547" })).toBe(
      "Eggs item 127547"
    );
  });

  it("preserves real product names", () => {
    expect(
      productLabel({
        name: "Organic baby spinach 200 g",
        sku: "104521",
        category: "Produce",
      })
    ).toBe("Organic baby spinach 200 g");
  });

  it("detects when the formatted label already contains the SKU", () => {
    expect(
      isSkuInProductLabel({
        name: "DAIRY 123347",
        sku: "123347",
        category: "DAIRY",
      })
    ).toBe(true);
    expect(
      isSkuInProductLabel({
        name: "Organic baby spinach 200 g",
        sku: "104521",
        category: "Produce",
      })
    ).toBe(false);
  });
});

describe("productTableParts", () => {
  it("splits generated <FAMILY> <SKU> names into Item <SKU> and family subtitle", () => {
    expect(
      productTableParts({
        name: "BREAD/BAKERY 153239",
        sku: "153239",
        category: "BREAD/BAKERY",
      })
    ).toEqual({ title: "Item 153239", subtitle: "Bread and bakery" });
  });

  it("preserves custom product names with family subtitle", () => {
    expect(
      productTableParts({
        name: "Organic milk 1 L",
        sku: "104521",
        category: "DAIRY",
      })
    ).toEqual({ title: "Organic milk 1 L", subtitle: "Dairy" });
  });
});

describe("storeLabel and storeShortLabel", () => {
  it("formats storeLabel with city and never repeats code in parentheses", () => {
    expect(
      storeLabel({ name: "Store 3 (Quito)", code: "3", city: "Quito" })
    ).toBe("Store 3 (Quito)");
    expect(storeLabel({ name: "Store 3", code: "3", city: "Quito" })).toBe(
      "Store 3 (Quito)"
    );
    expect(storeLabel({ name: "Store 3", code: "3" })).toBe("Store 3");
  });

  it("strips parenthetical city in storeShortLabel", () => {
    expect(storeShortLabel({ name: "Store 3 (Quito)" })).toBe("Store 3");
    expect(storeShortLabel({ name: "Store 3" })).toBe("Store 3");
  });
});

describe("order and date helpers", () => {
  it("checks order permissions by role", () => {
    expect(canManageOrders("admin")).toBe(true);
    expect(canManageOrders("purchasing_staff")).toBe(true);
    expect(canManageOrders("inventory_manager")).toBe(false);
    expect(canManageOrders(null)).toBe(false);
  });

  it("formats PO numbers and relative days", () => {
    expect(formatPoNumber(7)).toBe("PO-000007");
    expect(formatPoNumber(123)).toBe("PO-000123");
    expect(diffDaysIso("2017-07-18", "2017-07-20")).toBe(2);
    expect(formatDaysUntil(0)).toBe("today");
    expect(formatDaysUntil(1)).toBe("in 1 day");
    expect(formatDaysUntil(3)).toBe("in 3 days");
    expect(formatDaysUntil(-1)).toBe("1 day overdue");
    expect(formatDaysUntil(-4)).toBe("4 days overdue");
  });

  it("formats percentages with one decimal place", () => {
    expect(formatPercent(0.9881)).toBe("98.8%");
    expect(formatPercent(1)).toBe("100.0%");
    expect(formatPercent(null)).toBe("–");
  });
});
