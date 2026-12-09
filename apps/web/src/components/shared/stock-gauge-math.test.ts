import { describe, expect, it } from "vitest";
import { computeStockGaugeGeometry } from "@/components/shared/stock-gauge-math";

describe("computeStockGaugeGeometry", () => {
  it("computes contiguous stock + order bars, whiskers, and 10% headroom scale", () => {
    const g = computeStockGaugeGeometry({
      inStock: 12,
      suggestedOrder: 24,
      demandP10: 22,
      demandP50: 31,
      demandP90: 41,
      orderUpTo: 36,
    });

    expect(g.status).toBe("ready");
    if (g.status !== "ready") return;

    // Max raw value is 41 (p90), so domainMax = 41 * 1.1 = 45.1
    expect(g.domainMax).toBeCloseTo(45.1, 4);
    expect(g.stockBar.x).toBe(4);
    expect(g.orderBar.x).toBeCloseTo(g.stockBar.x + g.stockBar.width, 6);
    expect(g.p10X).toBeLessThan(g.p50X);
    expect(g.p50X).toBeLessThan(g.p90X);
    expect(g.orderUpToX).not.toBeNull();
    expect(g.ariaLabel).toContain("Target stock level 36.");
    expect(g.tooltipText).toContain("Scale compares values within this row only.");
  });

  it("handles zero stock with positive suggested order", () => {
    const g = computeStockGaugeGeometry({
      inStock: 0,
      suggestedOrder: 18,
      demandP10: 10,
      demandP50: 16,
      demandP90: 24,
      orderUpTo: 18,
    });

    expect(g.status).toBe("ready");
    if (g.status !== "ready") return;

    expect(g.stockBar.width).toBe(0);
    expect(g.orderBar.x).toBe(4);
    expect(g.orderBar.width).toBeGreaterThan(0);
    expect(g.ariaLabel).toContain("In stock 0.");
    expect(g.ariaLabel).toContain("Suggested order 18.");
  });

  it("matches exact accessible sentence when suggested order is zero", () => {
    const g = computeStockGaugeGeometry({
      inStock: 3.7,
      suggestedOrder: 0,
      demandP10: 0.1,
      demandP50: 3.5,
      demandP90: 11.0,
    });

    expect(g.status).toBe("ready");
    if (g.status !== "ready") return;

    expect(g.orderBar.width).toBe(0);
    expect(g.ariaLabel).toBe(
      "In stock 3.7. Expected demand 3.5, between 0.1 and 11.0. Suggested order 0."
    );
  });

  it("handles collapsed interval when P10 equals P90", () => {
    const g = computeStockGaugeGeometry({
      inStock: 5,
      suggestedOrder: 5,
      demandP10: 8,
      demandP50: 8,
      demandP90: 8,
    });

    expect(g.status).toBe("ready");
    if (g.status !== "ready") return;

    expect(g.p10X).toBeCloseTo(g.p50X, 6);
    expect(g.p50X).toBeCloseTo(g.p90X, 6);
  });

  it("handles all-zero values without NaN or Infinity", () => {
    const g = computeStockGaugeGeometry({
      inStock: 0,
      suggestedOrder: 0,
      demandP10: 0,
      demandP50: 0,
      demandP90: 0,
      orderUpTo: 0,
    });

    expect(g.status).toBe("ready");
    if (g.status !== "ready") return;

    expect(Number.isFinite(g.domainMax)).toBe(true);
    expect(g.stockBar.width).toBe(0);
    expect(g.orderBar.width).toBe(0);
    expect(g.p10X).toBe(4);
  });

  it("keeps very large values within SVG bounds", () => {
    const g = computeStockGaugeGeometry({
      inStock: 1420,
      suggestedOrder: 2850,
      demandP10: 3100,
      demandP50: 3850,
      demandP90: 4600,
      orderUpTo: 4300,
    });

    expect(g.status).toBe("ready");
    if (g.status !== "ready") return;

    expect(g.stockBar.x + g.stockBar.width).toBeLessThanOrEqual(176);
    expect(g.orderBar.x + g.orderBar.width).toBeLessThanOrEqual(176);
    expect(g.p90X).toBeLessThanOrEqual(176);
    expect(g.ariaLabel).toContain("1,420");
    expect(g.ariaLabel).toContain("2,850");
  });

  it("returns missing status when forecast values are null, undefined, or NaN", () => {
    const cases = [
      { inStock: 10, suggestedOrder: 0, demandP10: null, demandP50: 5, demandP90: 8 },
      { inStock: 10, suggestedOrder: 0, demandP10: 2, demandP50: undefined, demandP90: 8 },
      { inStock: 10, suggestedOrder: 0, demandP10: 2, demandP50: 5, demandP90: Number.NaN },
    ];

    for (const c of cases) {
      const g = computeStockGaugeGeometry(c);
      expect(g.status).toBe("missing");
      expect(g.ariaLabel).toBe("No forecast.");
    }
  });
});
