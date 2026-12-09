export interface StockGaugeInput {
  inStock: number | null | undefined;
  suggestedOrder: number | null | undefined;
  demandP10: number | null | undefined;
  demandP50: number | null | undefined;
  demandP90: number | null | undefined;
  orderUpTo?: number | null | undefined;
}

export interface StockGaugeGeometryReady {
  status: "ready";
  width: number;
  padX: number;
  domainMax: number;
  inStock: number;
  suggestedOrder: number;
  p10: number;
  p50: number;
  p90: number;
  orderUpTo: number | null;
  stockBar: { x: number; width: number };
  orderBar: { x: number; width: number };
  p10X: number;
  p50X: number;
  p90X: number;
  orderUpToX: number | null;
  ariaLabel: string;
  tooltipText: string;
}

export interface StockGaugeGeometryMissing {
  status: "missing";
  ariaLabel: string;
  tooltipText: string;
}

export type StockGaugeGeometry =
  | StockGaugeGeometryReady
  | StockGaugeGeometryMissing;

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatGaugeNumber(value: number, forceOneDecimal = false): string {
  const rounded = Math.round(value * 10) / 10;
  if (forceOneDecimal) {
    return rounded.toLocaleString("en-US", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  }
  return rounded.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

function hasFractionalTenths(value: number): boolean {
  const rounded = Math.round(value * 10) / 10;
  return Math.abs(rounded - Math.round(rounded)) > 1e-6;
}

export function computeStockGaugeGeometry(
  input: StockGaugeInput,
  options: { width?: number; padX?: number } = {}
): StockGaugeGeometry {
  const width = options.width ?? 180;
  const padX = options.padX ?? 4;
  const innerWidth = Math.max(1, width - padX * 2);

  if (
    !isFiniteNumber(input.demandP10) ||
    !isFiniteNumber(input.demandP50) ||
    !isFiniteNumber(input.demandP90)
  ) {
    return {
      status: "missing",
      ariaLabel: "No forecast.",
      tooltipText: "No forecast available for this item.",
    };
  }

  const stock = isFiniteNumber(input.inStock) ? Math.max(0, input.inStock) : 0;
  const order = isFiniteNumber(input.suggestedOrder)
    ? Math.max(0, input.suggestedOrder)
    : 0;

  const rawP10 = Math.max(0, input.demandP10);
  const rawP90 = Math.max(0, input.demandP90);
  const p10 = Math.min(rawP10, rawP90);
  const p90 = Math.max(rawP10, rawP90);
  const p50 = Math.min(p90, Math.max(p10, Math.max(0, input.demandP50)));

  const orderUpTo = isFiniteNumber(input.orderUpTo)
    ? Math.max(0, input.orderUpTo)
    : null;

  const totalAfterOrder = stock + order;
  const rawMax = Math.max(stock, totalAfterOrder, p90, orderUpTo ?? 0);
  const domainMax = rawMax === 0 ? 1 : rawMax * 1.1;

  const scaleX = (value: number): number =>
    padX + (value / domainMax) * innerWidth;

  const stockEnd = scaleX(stock);
  const orderEnd = scaleX(totalAfterOrder);

  const forceDemandDecimals =
    hasFractionalTenths(p10) ||
    hasFractionalTenths(p50) ||
    hasFractionalTenths(p90);

  const stockText = formatGaugeNumber(stock);
  const orderText = formatGaugeNumber(order);
  const p10Text = formatGaugeNumber(p10, forceDemandDecimals);
  const p50Text = formatGaugeNumber(p50, forceDemandDecimals);
  const p90Text = formatGaugeNumber(p90, forceDemandDecimals);

  const baseAria = `In stock ${stockText}. Expected demand ${p50Text}, between ${p10Text} and ${p90Text}. Suggested order ${orderText}.`;
  const ariaLabel =
    orderUpTo !== null
      ? `${baseAria} Target stock level ${formatGaugeNumber(orderUpTo)}.`
      : baseAria;

  return {
    status: "ready",
    width,
    padX,
    domainMax,
    inStock: stock,
    suggestedOrder: order,
    p10,
    p50,
    p90,
    orderUpTo,
    stockBar: {
      x: padX,
      width: Math.max(0, stockEnd - padX),
    },
    orderBar: {
      x: stockEnd,
      width: Math.max(0, orderEnd - stockEnd),
    },
    p10X: scaleX(p10),
    p50X: scaleX(p50),
    p90X: scaleX(p90),
    orderUpToX: orderUpTo !== null ? scaleX(orderUpTo) : null,
    ariaLabel,
    tooltipText: `${ariaLabel} Scale compares values within this row only.`,
  };
}
