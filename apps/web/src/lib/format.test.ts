import { describe, expect, it } from "vitest";
import {
  familyLabel,
  isSkuInProductLabel,
  productLabel,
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
