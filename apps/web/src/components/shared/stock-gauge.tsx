"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  computeStockGaugeGeometry,
  type StockGaugeInput,
} from "@/components/shared/stock-gauge-math";
import { formatNumber } from "@/components/shared/number-cell";

interface StockGaugeProps extends StockGaugeInput {
  variant?: "compact" | "large";
  responsiveCompact?: boolean;
  className?: string;
}

function StockGauge({
  inStock,
  suggestedOrder,
  demandP10,
  demandP50,
  demandP90,
  orderUpTo,
  variant = "compact",
  responsiveCompact = false,
  className,
}: StockGaugeProps) {
  const patternId = React.useId();
  const isLarge = variant === "large";
  const width = isLarge ? 380 : 180;
  const height = isLarge ? 44 : 20;
  const padX = isLarge ? 6 : 4;

  const geometry = computeStockGaugeGeometry(
    { inStock, suggestedOrder, demandP10, demandP50, demandP90, orderUpTo },
    { width, padX }
  );

  if (geometry.status === "missing") {
    if (isLarge) {
      return (
        <div
          data-slot="stock-gauge"
          data-variant="large"
          className={cn("border border-line bg-page px-4 py-3", className)}
          role="img"
          aria-label={geometry.ariaLabel}
        >
          <p className="text-sm font-medium text-muted">No forecast available</p>
          <p className="mt-1 text-xs text-muted">
            Run a forecast to compute expected demand, likely demand range, and a suggested order.
          </p>
        </div>
      );
    }

    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              data-slot="stock-gauge"
              data-variant="compact"
              role="img"
              tabIndex={0}
              aria-label={geometry.ariaLabel}
              className={cn(
                "inline-flex items-center rounded-[var(--radius-control)] outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2",
                responsiveCompact ? "w-[140px] xl:w-[180px]" : "w-[180px]",
                className
              )}
            />
          }
        >
          <svg
            width={responsiveCompact ? undefined : width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
            className={cn("block", responsiveCompact ? "h-[20px] w-full" : "")}
          >
            <line
              x1={82}
              x2={98}
              y1={10}
              y2={10}
              stroke="var(--muted)"
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          </svg>
        </TooltipTrigger>
        <TooltipContent>{geometry.tooltipText}</TooltipContent>
      </Tooltip>
    );
  }

  const barY = isLarge ? 14 : 6;
  const barHeight = isLarge ? 14 : 8;
  const midY = isLarge ? 21 : 10;
  const capTop = isLarge ? 12 : 6;
  const capBottom = isLarge ? 30 : 14;
  const dotR = isLarge ? 3.5 : 2.75;
  const targetTop = isLarge ? 5 : 2;
  const targetBottom = isLarge ? 39 : 18;

  const svgElement = (
    <svg
      width={isLarge || responsiveCompact ? "100%" : width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={
        isLarge
          ? "xMinYMid meet"
          : responsiveCompact
            ? "xMidYMid meet"
            : undefined
      }
      aria-hidden="true"
      className={cn("block", responsiveCompact && !isLarge ? "h-[20px] w-full" : "")}
    >
      <defs>
        <pattern
          id={patternId}
          width="5"
          height="5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="5"
            stroke="var(--kale)"
            strokeWidth="1.5"
            strokeOpacity="0.28"
          />
        </pattern>
      </defs>

      {/* Baseline track */}
      <line
        x1={padX}
        x2={width - padX}
        y1={midY}
        y2={midY}
        stroke="var(--line)"
        strokeWidth={1}
      />

      {/* In stock solid bar */}
      {geometry.stockBar.width > 0 ? (
        <rect
          x={geometry.stockBar.x}
          y={barY}
          width={geometry.stockBar.width}
          height={barHeight}
          rx={1}
          fill="var(--kale)"
        />
      ) : null}

      {/* Contiguous suggested order bar (soft fill + border + diagonal hatch) */}
      {geometry.orderBar.width > 0 ? (
        <g>
          <rect
            x={geometry.orderBar.x}
            y={barY}
            width={geometry.orderBar.width}
            height={barHeight}
            rx={1}
            fill="var(--kale-soft)"
          />
          <rect
            x={geometry.orderBar.x}
            y={barY}
            width={geometry.orderBar.width}
            height={barHeight}
            rx={1}
            fill={`url(#${patternId})`}
            stroke="var(--kale)"
            strokeWidth={1.25}
          />
        </g>
      ) : null}

      {/* P10-P90 expected demand whisker */}
      <line
        x1={geometry.p10X}
        x2={geometry.p90X}
        y1={midY}
        y2={midY}
        stroke="var(--ink)"
        strokeWidth={1.5}
      />
      <line
        x1={geometry.p10X}
        x2={geometry.p10X}
        y1={capTop}
        y2={capBottom}
        stroke="var(--ink)"
        strokeWidth={1.5}
      />
      <line
        x1={geometry.p90X}
        x2={geometry.p90X}
        y1={capTop}
        y2={capBottom}
        stroke="var(--ink)"
        strokeWidth={1.5}
      />

      {/* P50 median dot */}
      <circle
        cx={geometry.p50X}
        cy={midY}
        r={dotR}
        fill="var(--ink)"
        stroke="var(--paper)"
        strokeWidth={1}
      />

      {/* Order-up-to target marker */}
      {geometry.orderUpToX !== null ? (
        <line
          x1={geometry.orderUpToX}
          x2={geometry.orderUpToX}
          y1={targetTop}
          y2={targetBottom}
          stroke="var(--kale)"
          strokeWidth={1.75}
        />
      ) : null}
    </svg>
  );

  if (!isLarge) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              data-slot="stock-gauge"
              data-variant="compact"
              role="img"
              tabIndex={0}
              aria-label={geometry.ariaLabel}
              className={cn(
                "inline-flex items-center rounded-[var(--radius-control)] outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2",
                responsiveCompact ? "w-[140px] xl:w-[180px]" : "w-[180px]",
                className
              )}
            />
          }
        >
          {svgElement}
        </TooltipTrigger>
        <TooltipContent>{geometry.tooltipText}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div
      data-slot="stock-gauge"
      data-variant="large"
      role="img"
      aria-label={geometry.ariaLabel}
      className={cn("flex w-full max-w-[420px] flex-col gap-2.5", className)}
    >
      {/* Direct top labels for supply bars & order-up-to */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[length:var(--text-compact)]">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-3 bg-kale"
            />
            <span>In stock</span>
            <span className="num-tabular font-semibold">
              {formatNumber(geometry.inStock)}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-3 border border-kale bg-kale-soft"
            />
            <span>Suggested order</span>
            <span className="num-tabular font-semibold">
              {formatNumber(geometry.suggestedOrder)}
            </span>
          </span>
        </div>
        {geometry.orderUpTo !== null ? (
          <span className="inline-flex items-center gap-1.5 text-kale">
            <span
              aria-hidden="true"
              className="inline-block h-3 w-0.5 bg-kale"
            />
            <span>Target stock level</span>
            <span className="num-tabular font-semibold">
              {formatNumber(geometry.orderUpTo)}
            </span>
          </span>
        ) : null}
      </div>

      {svgElement}

      {/* Direct bottom labels for demand range */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[length:var(--text-compact)] text-muted">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span>
            Low demand{" "}
            <span className="num-tabular font-medium text-ink">
              {formatNumber(geometry.p10)}
            </span>
          </span>
          <span>
            Expected demand{" "}
            <span className="num-tabular font-semibold text-ink">
              {formatNumber(geometry.p50)}
            </span>
          </span>
          <span>
            High demand{" "}
            <span className="num-tabular font-medium text-ink">
              {formatNumber(geometry.p90)}
            </span>
          </span>
        </div>
        <span className="text-xs text-muted">
          Demand is expected to fall between the low and high values on 8 out of 10 days. Scale compares values within this row only.
        </span>
      </div>
    </div>
  );
}

export { StockGauge, type StockGaugeProps };
