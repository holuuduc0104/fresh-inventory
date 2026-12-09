import { cn } from "@/lib/utils";

interface FormatNumberOptions {
  maxDecimals?: number;
  fixedDecimals?: number;
}

function formatNumber(
  value: number | null | undefined,
  options: FormatNumberOptions = {}
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "–";
  }
  const { maxDecimals = 1, fixedDecimals } = options;
  if (fixedDecimals !== undefined) {
    return value.toLocaleString("en-US", {
      minimumFractionDigits: fixedDecimals,
      maximumFractionDigits: fixedDecimals,
    });
  }
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

interface NumberCellProps {
  value: number | null | undefined;
  maxDecimals?: number;
  fixedDecimals?: number;
  unit?: string;
  className?: string;
}

function NumberCell({
  value,
  maxDecimals = 1,
  fixedDecimals,
  unit,
  className,
}: NumberCellProps) {
  const formatted = formatNumber(value, { maxDecimals, fixedDecimals });
  return (
    <span
      data-slot="number-cell"
      className={cn(
        "num-tabular block w-full text-right whitespace-nowrap",
        className
      )}
    >
      {formatted}
      {unit && formatted !== "–" ? (
        <span className="ml-1 text-xs text-muted">{unit}</span>
      ) : null}
    </span>
  );
}

export { NumberCell, formatNumber, type NumberCellProps, type FormatNumberOptions };
