"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useSession } from "@/components/layout/session-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell, formatNumber } from "@/components/shared/number-cell";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { formatApiError, proxyFetch } from "@/lib/api";
import {
  CHART_AXIS_TICK,
  CHART_COLORS,
  CHART_GRID_PROPS,
} from "@/lib/chart-theme";
import { downloadProxyCsv } from "@/lib/download";
import {
  familyLabel,
  formatBusinessDate,
  formatPercent,
  formatRoleLabel,
  formatShortDate,
  storeLabel,
} from "@/lib/format";
import type {
  DailyPerformanceReport,
  ForecastAccuracyReport,
  RecommendationDecisionsReport,
  Store,
} from "@/types/api";

type ReportTab =
  | "daily-performance"
  | "forecast-accuracy"
  | "recommendation-decisions";

function formatCost(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ChartTooltipBox({
  active,
  label,
  rows,
}: {
  active?: boolean;
  label?: string;
  rows: Array<{ name: string; value: string; color?: string }>;
}) {
  if (!active || rows.length === 0) return null;
  return (
    <div className="rounded-[var(--radius-surface)] border border-line bg-paper px-3 py-2 text-xs text-ink shadow-[var(--shadow-floating)]">
      {label ? <div className="mb-1 font-medium text-ink">{label}</div> : null}
      <div className="space-y-0.5">
        {rows.map((r) => (
          <div
            key={r.name}
            className="flex items-center justify-between gap-4"
          >
            <span className="text-muted">{r.name}</span>
            <span className="num-tabular font-medium text-ink">{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReportsView() {
  const { businessDate, loading: sessionLoading, canAct } = useSession();
  const { add: addToast } = useToast();

  const [activeTab, setActiveTab] =
    React.useState<ReportTab>("daily-performance");
  const [stores, setStores] = React.useState<Store[]>([]);
  const [storeFilter, setStoreFilter] = React.useState("all");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");

  const [dailyReport, setDailyReport] =
    React.useState<DailyPerformanceReport | null>(null);
  const [accuracyReport, setAccuracyReport] =
    React.useState<ForecastAccuracyReport | null>(null);
  const [decisionsReport, setDecisionsReport] =
    React.useState<RecommendationDecisionsReport | null>(null);

  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [reloadTick, setReloadTick] = React.useState(0);

  React.useEffect(() => {
    if (sessionLoading || !canAct) return;
    let active = true;
    proxyFetch<Store[]>("/stores?include_inactive=true")
      .then((data) => {
        if (active) setStores(data);
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      active = false;
    };
  }, [sessionLoading, canAct]);

  const queryString = React.useMemo(() => {
    const params = new URLSearchParams();
    if (dateFrom) params.set("date_from", dateFrom);
    if (dateTo) params.set("date_to", dateTo);
    if (storeFilter !== "all") params.set("store_id", storeFilter);
    const str = params.toString();
    return str ? `?${str}` : "";
  }, [dateFrom, dateTo, storeFilter]);

  React.useEffect(() => {
    if (sessionLoading || !canAct) return;
    let active = true;
    Promise.all([
      proxyFetch<DailyPerformanceReport>(
        `/reports/daily-performance${queryString}`
      ),
      proxyFetch<ForecastAccuracyReport>(
        `/reports/forecast-accuracy${queryString}`
      ),
      proxyFetch<RecommendationDecisionsReport>(
        `/reports/recommendation-decisions${queryString}`
      ),
    ])
      .then(([dp, fa, rd]) => {
        if (!active) return;
        setDailyReport(dp);
        setAccuracyReport(fa);
        setDecisionsReport(rd);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load reports"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionLoading, canAct, queryString, reloadTick]);

  if (sessionLoading) {
    return (
      <div className="max-w-[1160px] space-y-6 pb-12">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!canAct) {
    return (
      <div className="max-w-[820px] space-y-6 pb-12">
        <PageHeader title="Reports" />
        <ErrorNotice
          title="You do not have access to this page."
          detail="Only Administrators and Inventory Managers can view reports and export report data."
          action={
            <Link href="/dashboard">
              <Button variant="secondary" size="sm">
                Back to dashboard
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  async function handleExport() {
    setExporting(true);
    try {
      const datePart = (businessDate ?? "2017-07-18").slice(0, 10);
      await downloadProxyCsv(
        `/reports/${activeTab}/export${queryString}`,
        `fresh-inventory_${activeTab}_${datePart}.csv`
      );
      addToast({
        title: "CSV exported",
        description: `Downloaded ${activeTab} report.`,
      });
    } catch (err) {
      const formatted = formatApiError(err, "Could not export CSV");
      addToast({
        title: formatted.title,
        description: formatted.detail,
        type: "error",
      });
    } finally {
      setExporting(false);
    }
  }

  const hasFilters = storeFilter !== "all" || dateFrom !== "" || dateTo !== "";
  const selectedStoreLabel =
    storeFilter === "all"
      ? "All stores"
      : (() => {
          const match = stores.find((s) => String(s.id) === storeFilter);
          return match ? storeLabel(match) : `Store ${storeFilter}`;
        })();

  const dailyChartData = (dailyReport?.days ?? []).map((d) => ({
    ...d,
    dateLabel: formatShortDate(d.business_date),
    fillPct: Number((d.fill_rate * 100).toFixed(1)),
    wastePct: Number((d.waste_rate * 100).toFixed(1)),
  }));

  const accuracyChartData = (accuracyReport?.by_horizon ?? []).map((h) => ({
    horizonLabel: `Day ${h.horizon_days}`,
    wapePct: h.wape !== null ? Number((h.wape * 100).toFixed(1)) : null,
    coveragePct:
      h.coverage !== null ? Number((h.coverage * 100).toFixed(1)) : null,
  }));

  const decisionChartData = decisionsReport
    ? [
        { name: "Approved", count: decisionsReport.by_status.approved },
        { name: "Edited", count: decisionsReport.edited_count },
        { name: "Rejected", count: decisionsReport.by_status.rejected },
        { name: "Pending", count: decisionsReport.by_status.pending },
        { name: "Superseded", count: decisionsReport.by_status.superseded },
      ]
    : [];

  return (
    <div className="max-w-[1160px] space-y-6 pb-12">
      <PageHeader
        title="Reports"
        description="Track daily service performance, forecast accuracy on closed days, and replenishment decisions."
        actions={
          <Button
            variant="secondary"
            disabled={loading || exporting}
            onClick={() => void handleExport()}
          >
            {exporting ? "Exporting..." : "Export CSV"}
          </Button>
        }
      />

      <div className="border border-line bg-paper p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="rep-store">Store</FieldLabel>
            <Select
              value={storeFilter}
              onValueChange={(val) => {
                setStoreFilter(val ?? "all");
                setLoading(true);
              }}
            >
              <SelectTrigger id="rep-store">
                <SelectValue>{() => selectedStoreLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All stores</SelectItem>
                {stores.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {storeLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="rep-from">Date from</FieldLabel>
            <Input
              id="rep-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setLoading(true);
              }}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="rep-to">Date to</FieldLabel>
            <Input
              id="rep-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setLoading(true);
              }}
            />
          </Field>
        </div>

        {hasFilters ? (
          <div className="mt-3 flex justify-end border-t border-line pt-3">
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                setStoreFilter("all");
                setDateFrom("");
                setDateTo("");
                setLoading(true);
              }}
            >
              Reset filters
            </Button>
          </div>
        ) : null}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as ReportTab)}
      >
        <TabsList>
          <TabsTrigger value="daily-performance">Daily performance</TabsTrigger>
          <TabsTrigger value="forecast-accuracy">Forecast accuracy</TabsTrigger>
          <TabsTrigger value="recommendation-decisions">
            Recommendation decisions
          </TabsTrigger>
        </TabsList>

        {loadError ? (
          <div className="pt-4">
            <ErrorNotice
              title={loadError.title}
              detail={loadError.detail}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    setReloadTick((t) => t + 1);
                  }}
                >
                  Retry
                </Button>
              }
            />
          </div>
        ) : loading ? (
          <div className="space-y-4 pt-4">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : (
          <>
            {/* Tab 1: Daily performance */}
            <TabsContent value="daily-performance" className="space-y-8">
              {!dailyReport || dailyReport.days.length === 0 ? (
                <EmptyState
                  title="No closed days yet"
                  guidance="Close at least one business day from the Dashboard to see daily performance."
                  action={
                    <Link href="/dashboard">
                      <Button variant="secondary" size="sm">
                        Open dashboard
                      </Button>
                    </Link>
                  }
                />
              ) : (
                <>
                  <section className="divide-y divide-line border-y border-line bg-paper text-sm">
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Closed days</span>
                      <span className="num-tabular font-semibold text-ink">
                        {dailyReport.totals.days_count}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Period fill rate</span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatPercent(dailyReport.totals.fill_rate)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Period waste rate</span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatPercent(dailyReport.totals.waste_rate)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Short units</span>
                      <div className="w-36">
                        <NumberCell
                          value={dailyReport.totals.lost_units}
                          fixedDecimals={1}
                          unit="units"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Expired units</span>
                      <div className="w-36">
                        <NumberCell
                          value={dailyReport.totals.expired_units}
                          fixedDecimals={1}
                          unit="units"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">
                        Total cost (shortage + waste)
                      </span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatCost(dailyReport.totals.total_cost)}
                      </span>
                    </div>
                  </section>

                  <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="border border-line bg-paper p-4">
                      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink">
                          Fill rate and waste rate (%)
                        </h3>
                        <span className="text-xs text-muted">
                          Fill rate (kale), Waste rate (amber)
                        </span>
                      </div>
                      <div className="h-56 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={dailyChartData}>
                            <CartesianGrid {...CHART_GRID_PROPS} />
                            <XAxis
                              dataKey="dateLabel"
                              tick={CHART_AXIS_TICK}
                              axisLine={{ stroke: CHART_COLORS.grid }}
                              tickLine={false}
                            />
                            <YAxis
                              domain={[0, 100]}
                              tick={CHART_AXIS_TICK}
                              axisLine={false}
                              tickLine={false}
                              width={38}
                            />
                            <RechartsTooltip
                              content={({ active, payload, label }) => {
                                const row = payload?.[0]?.payload as
                                  | (typeof dailyChartData)[number]
                                  | undefined;
                                if (!row) return null;
                                return (
                                  <ChartTooltipBox
                                    active={active}
                                    label={String(label ?? "")}
                                    rows={[
                                      {
                                        name: "Fill rate",
                                        value: `${row.fillPct.toFixed(1)}%`,
                                      },
                                      {
                                        name: "Waste rate",
                                        value: `${row.wastePct.toFixed(1)}%`,
                                      },
                                    ]}
                                  />
                                );
                              }}
                            />
                            <Line
                              type="linear"
                              dataKey="fillPct"
                              stroke="var(--kale)"
                              strokeWidth={2}
                              dot={{ r: 3, fill: "var(--kale)" }}
                              isAnimationActive={false}
                            />
                            <Line
                              type="linear"
                              dataKey="wastePct"
                              stroke="var(--flag-expiry)"
                              strokeWidth={2}
                              dot={{ r: 3, fill: "var(--flag-expiry)" }}
                              isAnimationActive={false}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="border border-line bg-paper p-4">
                      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink">
                          Daily and cumulative cost
                        </h3>
                        <span className="text-xs text-muted">
                          Daily (ink), Cumulative (kale)
                        </span>
                      </div>
                      <div className="h-56 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={dailyChartData}>
                            <CartesianGrid {...CHART_GRID_PROPS} />
                            <XAxis
                              dataKey="dateLabel"
                              tick={CHART_AXIS_TICK}
                              axisLine={{ stroke: CHART_COLORS.grid }}
                              tickLine={false}
                            />
                            <YAxis
                              tick={CHART_AXIS_TICK}
                              axisLine={false}
                              tickLine={false}
                              width={52}
                            />
                            <RechartsTooltip
                              content={({ active, payload, label }) => {
                                const row = payload?.[0]?.payload as
                                  | (typeof dailyChartData)[number]
                                  | undefined;
                                if (!row) return null;
                                return (
                                  <ChartTooltipBox
                                    active={active}
                                    label={String(label ?? "")}
                                    rows={[
                                      {
                                        name: "Daily cost",
                                        value: formatCost(row.daily_cost),
                                      },
                                      {
                                        name: "Cumulative cost",
                                        value: formatCost(row.cumulative_cost),
                                      },
                                    ]}
                                  />
                                );
                              }}
                            />
                            <Line
                              type="linear"
                              dataKey="daily_cost"
                              stroke="var(--ink)"
                              strokeWidth={1.5}
                              dot={{ r: 3, fill: "var(--ink)" }}
                              isAnimationActive={false}
                            />
                            <Line
                              type="linear"
                              dataKey="cumulative_cost"
                              stroke="var(--kale)"
                              strokeWidth={2}
                              dot={{ r: 3, fill: "var(--kale)" }}
                              isAnimationActive={false}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </section>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead className="text-right">Sales</TableHead>
                        <TableHead className="text-right">Sold</TableHead>
                        <TableHead className="text-right">Short</TableHead>
                        <TableHead className="text-right">Expired</TableHead>
                        <TableHead className="text-right">Fill rate</TableHead>
                        <TableHead className="text-right">Waste rate</TableHead>
                        <TableHead className="text-right">Daily cost</TableHead>
                        <TableHead className="text-right">
                          Cumulative cost
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dailyReport.days.map((day) => (
                        <TableRow key={day.business_date}>
                          <TableCell className="whitespace-nowrap font-medium text-ink">
                            {formatBusinessDate(day.business_date)}
                          </TableCell>
                          <TableCell>
                            <NumberCell
                              value={day.sales_units}
                              fixedDecimals={1}
                            />
                          </TableCell>
                          <TableCell>
                            <NumberCell
                              value={day.fulfilled_units}
                              fixedDecimals={1}
                            />
                          </TableCell>
                          <TableCell>
                            <NumberCell
                              value={day.lost_units}
                              fixedDecimals={1}
                            />
                          </TableCell>
                          <TableCell>
                            <NumberCell
                              value={day.expired_units}
                              fixedDecimals={1}
                            />
                          </TableCell>
                          <TableCell className="num-tabular text-right">
                            {formatPercent(day.fill_rate)}
                          </TableCell>
                          <TableCell className="num-tabular text-right">
                            {formatPercent(day.waste_rate)}
                          </TableCell>
                          <TableCell className="num-tabular text-right">
                            {formatCost(day.daily_cost)}
                          </TableCell>
                          <TableCell className="num-tabular text-right font-semibold">
                            {formatCost(day.cumulative_cost)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </>
              )}
            </TabsContent>

            {/* Tab 2: Forecast accuracy */}
            <TabsContent value="forecast-accuracy" className="space-y-8">
              {!accuracyReport || accuracyReport.evaluated_rows === 0 ? (
                <EmptyState
                  title="No forecast accuracy data yet"
                  guidance="Run a forecast and close at least one day to see accuracy."
                  action={
                    <Link href="/dashboard">
                      <Button variant="secondary" size="sm">
                        Open dashboard
                      </Button>
                    </Link>
                  }
                />
              ) : (
                <>
                  <section className="divide-y divide-line border-y border-line bg-paper text-sm">
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Overall WAPE</span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatPercent(accuracyReport.overall.wape)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">
                        Likely range (P10 to P90) coverage
                      </span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatPercent(accuracyReport.overall.coverage)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Evaluated forecasts</span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatNumber(accuracyReport.evaluated_rows, {
                          fixedDecimals: 0,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Closed days covered</span>
                      <span className="num-tabular font-semibold text-ink">
                        {accuracyReport.closed_days_count}
                      </span>
                    </div>
                  </section>

                  <section className="space-y-2 border border-line bg-paper p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-ink">
                        Accuracy by forecast horizon (%)
                      </h3>
                      <span className="text-xs text-muted">
                        Coverage (kale), WAPE (ink)
                      </span>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={accuracyChartData}>
                          <CartesianGrid {...CHART_GRID_PROPS} />
                          <XAxis
                            dataKey="horizonLabel"
                            tick={CHART_AXIS_TICK}
                            axisLine={{ stroke: CHART_COLORS.grid }}
                            tickLine={false}
                          />
                          <YAxis
                            domain={[0, 100]}
                            tick={CHART_AXIS_TICK}
                            axisLine={false}
                            tickLine={false}
                            width={38}
                          />
                          <RechartsTooltip
                            content={({ active, payload, label }) => {
                              const row = payload?.[0]?.payload as
                                | (typeof accuracyChartData)[number]
                                | undefined;
                              if (!row) return null;
                              return (
                                <ChartTooltipBox
                                  active={active}
                                  label={String(label ?? "")}
                                  rows={[
                                    {
                                      name: "WAPE",
                                      value:
                                        row.wapePct !== null
                                          ? `${row.wapePct.toFixed(1)}%`
                                          : "–",
                                    },
                                    {
                                      name: "P10-P90 coverage",
                                      value:
                                        row.coveragePct !== null
                                          ? `${row.coveragePct.toFixed(1)}%`
                                          : "–",
                                    },
                                  ]}
                                />
                              );
                            }}
                          />
                          <Line
                            type="linear"
                            dataKey="coveragePct"
                            stroke="var(--kale)"
                            strokeWidth={2}
                            dot={{ r: 3, fill: "var(--kale)" }}
                            isAnimationActive={false}
                          />
                          <Line
                            type="linear"
                            dataKey="wapePct"
                            stroke="var(--ink)"
                            strokeWidth={1.5}
                            dot={{ r: 3, fill: "var(--ink)" }}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="max-w-[70ch] pt-1 text-xs text-muted">
                      {accuracyReport.rule_note}
                    </p>
                  </section>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <section className="space-y-3">
                      <h3 className="text-base font-semibold text-ink">
                        By product family
                      </h3>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Family</TableHead>
                            <TableHead className="text-right">Rows</TableHead>
                            <TableHead className="text-right">WAPE</TableHead>
                            <TableHead className="text-right">
                              Coverage
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {accuracyReport.by_family.map((f) => (
                            <TableRow key={f.family}>
                              <TableCell className="font-medium text-ink">
                                {familyLabel(f.family)}
                              </TableCell>
                              <TableCell>
                                <NumberCell value={f.rows} fixedDecimals={0} />
                              </TableCell>
                              <TableCell className="num-tabular text-right">
                                {formatPercent(f.wape)}
                              </TableCell>
                              <TableCell className="num-tabular text-right">
                                {formatPercent(f.coverage)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </section>

                    <section className="space-y-3">
                      <h3 className="text-base font-semibold text-ink">
                        By horizon
                      </h3>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Horizon</TableHead>
                            <TableHead className="text-right">Rows</TableHead>
                            <TableHead className="text-right">WAPE</TableHead>
                            <TableHead className="text-right">
                              Coverage
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {accuracyReport.by_horizon.map((h) => (
                            <TableRow key={h.horizon_days}>
                              <TableCell className="font-medium text-ink">
                                Day {h.horizon_days}
                              </TableCell>
                              <TableCell>
                                <NumberCell value={h.rows} fixedDecimals={0} />
                              </TableCell>
                              <TableCell className="num-tabular text-right">
                                {formatPercent(h.wape)}
                              </TableCell>
                              <TableCell className="num-tabular text-right">
                                {formatPercent(h.coverage)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </section>
                  </div>
                </>
              )}
            </TabsContent>

            {/* Tab 3: Recommendation decisions */}
            <TabsContent value="recommendation-decisions" className="space-y-8">
              {!decisionsReport ||
              decisionsReport.total_recommendations === 0 ? (
                <EmptyState
                  title="No recommendations yet"
                  guidance="Run a forecast from the Dashboard to start tracking replenishment decisions."
                  action={
                    <Link href="/dashboard">
                      <Button variant="secondary" size="sm">
                        Open dashboard
                      </Button>
                    </Link>
                  }
                />
              ) : (
                <>
                  <section className="divide-y divide-line border-y border-line bg-paper text-sm">
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Total suggestions</span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatNumber(decisionsReport.total_recommendations, {
                          fixedDecimals: 0,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">Acceptance rate</span>
                      <span className="num-tabular font-semibold text-ink">
                        {formatPercent(decisionsReport.acceptance_rate)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <span className="text-muted">
                        Quantity adjustments (average change)
                      </span>
                      <span className="num-tabular font-semibold text-ink">
                        {decisionsReport.edited_count} (
                        {decisionsReport.avg_qty_delta !== null
                          ? `${decisionsReport.avg_qty_delta >= 0 ? "+" : ""}${formatNumber(decisionsReport.avg_qty_delta)}`
                          : "–"}
                        )
                      </span>
                    </div>
                  </section>

                  <section className="border border-line bg-paper p-4">
                    <h3 className="mb-3 text-sm font-semibold text-ink">
                      Suggestions by status
                    </h3>
                    <div className="h-52 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={decisionChartData}>
                          <CartesianGrid {...CHART_GRID_PROPS} />
                          <XAxis
                            dataKey="name"
                            tick={CHART_AXIS_TICK}
                            axisLine={{ stroke: CHART_COLORS.grid }}
                            tickLine={false}
                          />
                          <YAxis
                            tick={CHART_AXIS_TICK}
                            axisLine={false}
                            tickLine={false}
                            width={44}
                          />
                          <RechartsTooltip
                            content={({ active, payload, label }) => {
                              const row = payload?.[0]?.payload as
                                | (typeof decisionChartData)[number]
                                | undefined;
                              if (!row) return null;
                              return (
                                <ChartTooltipBox
                                  active={active}
                                  label={String(label ?? "")}
                                  rows={[
                                    {
                                      name: "Count",
                                      value: formatNumber(row.count, {
                                        fixedDecimals: 0,
                                      }),
                                    },
                                  ]}
                                />
                              );
                            }}
                          />
                          <Bar
                            dataKey="count"
                            fill="var(--kale)"
                            isAnimationActive={false}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </section>

                  <section className="space-y-3">
                    <h3 className="text-base font-semibold text-ink">
                      Decisions by user
                    </h3>
                    {decisionsReport.by_user.length === 0 ? (
                      <p className="text-sm text-muted">
                        No user decisions recorded in this range yet.
                      </p>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>User</TableHead>
                            <TableHead>Role</TableHead>
                            <TableHead className="text-right">
                              Approved
                            </TableHead>
                            <TableHead className="text-right">Edited</TableHead>
                            <TableHead className="text-right">
                              Rejected
                            </TableHead>
                            <TableHead className="text-right">
                              Average change
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {decisionsReport.by_user.map((u) => (
                            <TableRow key={u.user_id}>
                              <TableCell className="font-medium text-ink">
                                {u.name}
                              </TableCell>
                              <TableCell className="text-muted">
                                {formatRoleLabel(u.role)}
                              </TableCell>
                              <TableCell>
                                <NumberCell
                                  value={u.approved}
                                  fixedDecimals={0}
                                />
                              </TableCell>
                              <TableCell>
                                <NumberCell
                                  value={u.edited}
                                  fixedDecimals={0}
                                />
                              </TableCell>
                              <TableCell>
                                <NumberCell
                                  value={u.rejected}
                                  fixedDecimals={0}
                                />
                              </TableCell>
                              <TableCell>
                                <NumberCell
                                  value={u.avg_qty_delta}
                                  maxDecimals={1}
                                />
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </section>

                  <section className="space-y-3">
                    <h3 className="text-base font-semibold text-ink">
                      Decisions by product family
                    </h3>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Family</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead className="text-right">Approved</TableHead>
                          <TableHead className="text-right">Edited</TableHead>
                          <TableHead className="text-right">Rejected</TableHead>
                          <TableHead className="text-right">Pending</TableHead>
                          <TableHead className="text-right">
                            Acceptance
                          </TableHead>
                          <TableHead className="text-right">
                            Avg change
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {decisionsReport.by_family.map((f) => (
                          <TableRow key={f.family}>
                            <TableCell className="font-medium text-ink">
                              {familyLabel(f.family)}
                            </TableCell>
                            <TableCell>
                              <NumberCell value={f.total} fixedDecimals={0} />
                            </TableCell>
                            <TableCell>
                              <NumberCell
                                value={f.approved}
                                fixedDecimals={0}
                              />
                            </TableCell>
                            <TableCell>
                              <NumberCell value={f.edited} fixedDecimals={0} />
                            </TableCell>
                            <TableCell>
                              <NumberCell
                                value={f.rejected}
                                fixedDecimals={0}
                              />
                            </TableCell>
                            <TableCell>
                              <NumberCell value={f.pending} fixedDecimals={0} />
                            </TableCell>
                            <TableCell className="num-tabular text-right">
                              {formatPercent(f.acceptance_rate)}
                            </TableCell>
                            <TableCell>
                              <NumberCell
                                value={f.avg_qty_delta}
                                maxDecimals={1}
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </section>
                </>
              )}
            </TabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
