import { describe, expect, it } from "vitest";
import { formatNumber } from "@/components/shared/number-cell";

describe("formatNumber", () => {
  it("formats fixed 1-decimal numbers for stock and demand columns", () => {
    expect(formatNumber(7, { fixedDecimals: 1 })).toBe("7.0");
    expect(formatNumber(0, { fixedDecimals: 1 })).toBe("0.0");
    expect(formatNumber(3.74, { fixedDecimals: 1 })).toBe("3.7");
    expect(formatNumber(1240.5, { fixedDecimals: 1 })).toBe("1,240.5");
  });

  it("formats fixed 0-decimal integers for suggested order columns", () => {
    expect(formatNumber(12, { fixedDecimals: 0 })).toBe("12");
    expect(formatNumber(0, { fixedDecimals: 0 })).toBe("0");
    expect(formatNumber(2270, { fixedDecimals: 0 })).toBe("2,270");
  });

  it("formats up to 1 decimal place by default", () => {
    expect(formatNumber(7)).toBe("7");
    expect(formatNumber(3.74)).toBe("3.7");
  });

  it("returns en-dash for missing or non-finite values", () => {
    expect(formatNumber(null, { fixedDecimals: 1 })).toBe("–");
    expect(formatNumber(undefined, { fixedDecimals: 0 })).toBe("–");
    expect(formatNumber(Number.NaN)).toBe("–");
  });
});
