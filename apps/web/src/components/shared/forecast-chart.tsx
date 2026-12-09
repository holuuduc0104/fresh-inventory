"use client";

import * as React from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";
import {
  CHART_AXIS_TICK,
  CHART_COLORS,
  CHART_GRID_PROPS,
  CHART_LINE_STYLES,
} from "@/lib/chart-theme";
import { formatNumber } from "@/components/shared/number-cell";

export interface ForecastChartPoint {
  dateLabel: string;
  actual?: number | null;
  p50?: number | null;
  band?: [number, number] | null;
}

interface ForecastChartProps {
  data: ForecastChartPoint[];
  businessDateLabel: string;
  title?: string;
  className?: string;
}

interface ChartTooltipPayloadItem {
  payload?: ForecastChartPoint;
}

function ForecastChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: ChartTooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const point = payload[0]?.payload;
  if (!point) {
    return null;
  }

  return (
    <div className="rounded-[var(--radius-surface)] border border-line bg-paper px-3 py-2 text-xs text-ink shadow-[var(--shadow-floating)]">
      <p className="font-medium text-ink">{label}</p>
      <div className="mt-1 flex flex-col gap-0.5 num-tabular">
        {point.actual !== null && point.actual !== undefined ? (
          <p className="text-ink">
            Actual sales: <span className="font-semibold">{formatNumber(point.actual)}</span>
          </p>
        ) : null}
        {point.p50 !== null && point.p50 !== undefined ? (
          <p className="text-kale">
            Expected (P50): <span className="font-semibold">{formatNumber(point.p50)}</span>
          </p>
        ) : null}
        {point.band ? (
          <p className="text-muted">
            Low (P10) {formatNumber(point.band[0])}, High (P90) {formatNumber(point.band[1])}
          </p>
        ) : null}
      </div>
    </div>
  );
}

const emptySubscribe = () => () => {};

function useIsMounted(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function ForecastChart({
  data,
  businessDateLabel,
  title,
  className,
}: ForecastChartProps) {
  const mounted = useIsMounted();
  const lastForecast = [...data]
    .reverse()
    .find(
      (point) =>
        point.p50 !== null &&
        point.p50 !== undefined &&
        Array.isArray(point.band)
    );
  const firstActual = data.find(
    (point) => point.actual !== null && point.actual !== undefined
  );

  return (
    <div
      data-slot="forecast-chart"
      className={cn("border border-line bg-paper p-5", className)}
    >
      {title ? (
        <h3 className="mb-3 text-base font-semibold text-ink">{title}</h3>
      ) : null}

      <div className="h-[260px] w-full">
        {mounted ? (
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart
              data={data}
              margin={{ top: 18, right: 112, left: 0, bottom: 4 }}
            >
              <CartesianGrid {...CHART_GRID_PROPS} />
              <XAxis
                dataKey="dateLabel"
                tick={CHART_AXIS_TICK}
                axisLine={{ stroke: CHART_COLORS.grid }}
                tickLine={false}
                minTickGap={36}
                padding={{ left: 8, right: 8 }}
              />
              <YAxis
                tick={CHART_AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={38}
              />
              <Tooltip content={<ForecastChartTooltip />} />
              <ReferenceLine
                x={businessDateLabel}
                stroke={CHART_COLORS.businessDate}
                strokeDasharray="3 3"
                strokeWidth={1.25}
                label={{
                  value: "Business date",
                  position: "insideTopRight",
                  fill: CHART_COLORS.businessDate,
                  fontSize: 12,
                  fontFamily: "var(--font-app)",
                }}
              />
              {firstActual ? (
                <ReferenceLine
                  x={data[2]?.dateLabel ?? firstActual.dateLabel}
                  stroke="none"
                  label={{
                    value: "Actual sales",
                    position: "insideTopLeft",
                    fill: CHART_COLORS.history,
                    fontSize: 12,
                    fontFamily: "var(--font-app)",
                  }}
                />
              ) : null}
              <Area
                type="monotone"
                dataKey="band"
                {...CHART_LINE_STYLES.band}
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="actual"
                {...CHART_LINE_STYLES.history}
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="p50"
                {...CHART_LINE_STYLES.p50}
                connectNulls={false}
              />
              {lastForecast && lastForecast.p50 !== null && lastForecast.p50 !== undefined ? (
                <ReferenceDot
                  x={lastForecast.dateLabel}
                  y={lastForecast.p50}
                  r={0}
                  label={{
                    value: "Expected demand",
                    position: "right",
                    fill: CHART_COLORS.p50,
                    fontSize: 12,
                    fontWeight: 500,
                    fontFamily: "var(--font-app)",
                    offset: 8,
                  }}
                />
              ) : null}
              {lastForecast?.band ? (
                <ReferenceDot
                  x={lastForecast.dateLabel}
                  y={lastForecast.band[1]}
                  r={0}
                  label={{
                    value: "Likely range",
                    position: "right",
                    fill: CHART_COLORS.axis,
                    fontSize: 12,
                    fontFamily: "var(--font-app)",
                    offset: 8,
                  }}
                />
              ) : null}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-full w-full bg-page/50" aria-hidden="true" />
        )}
      </div>
    </div>
  );
}

export { ForecastChart, type ForecastChartProps };
