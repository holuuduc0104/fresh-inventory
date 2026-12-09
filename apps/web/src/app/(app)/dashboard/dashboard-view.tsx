"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useSession } from "@/components/layout/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { FlagMark } from "@/components/shared/flag-mark";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell } from "@/components/shared/number-cell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { ApiError, formatApiError, proxyFetch } from "@/lib/api";
import { familyLabel, formatBusinessDate, formatDateTime } from "@/lib/format";
import type { DashboardSummary, RunForecastResponse } from "@/types/api";

interface MergedFamilyRow {
  family: string;
  suggested_units: number;
  item_count: number;
  stockout: number;
  expiry: number;
  overstock: number;
  normal: number;
}

export function DashboardView() {
  const router = useRouter();
  const { canAct, refreshSession } = useSession();
  const { add: addToast } = useToast();

  const [summary, setSummary] = React.useState<DashboardSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [runningForecast, setRunningForecast] = React.useState(false);
  const [runError, setRunError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const loadSummary = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await proxyFetch<DashboardSummary>("/dashboard/summary");
      setSummary(data);
    } catch (err) {
      setLoadError(formatApiError(err, "Could not load dashboard summary"));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    proxyFetch<DashboardSummary>("/dashboard/summary")
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load dashboard summary"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleRunForecast() {
    setConfirmOpen(false);
    setRunError(null);
    setRunningForecast(true);

    try {
      const result = await proxyFetch<RunForecastResponse>("/forecast-runs", {
        method: "POST",
      });
      await Promise.all([loadSummary(), refreshSession()]);
      addToast({
        title: "Forecast finished",
        description: `${result.recommendations_count} suggestions ready for review.`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setRunError({
          title: "Forecast already running",
          detail: "A forecast is already running. Wait for it to finish.",
        });
        void loadSummary();
      } else if (err instanceof ApiError && err.status === 502) {
        setRunError({
          title: "Forecasting service unavailable",
          detail: "The forecasting service did not respond. Try again in a minute.",
        });
      } else {
        setRunError(formatApiError(err, "Could not run forecast"));
      }
    } finally {
      setRunningForecast(false);
    }
  }

  const businessDateText = summary
    ? formatBusinessDate(summary.business_date)
    : "18 Jul 2017";

  const isRunActive = runningForecast || summary?.running_run !== null;

  const familyRows = React.useMemo<MergedFamilyRow[]>(() => {
    if (!summary) return [];
    const flagMap = new Map(
      summary.recommendations.flagged_by_family.map((f) => [f.family, f])
    );
    return summary.recommendations.units_by_family.map((u) => {
      const flags = flagMap.get(u.family);
      return {
        family: u.family,
        suggested_units: u.suggested_units,
        item_count: u.item_count,
        stockout: flags?.stockout ?? 0,
        expiry: flags?.expiry ?? 0,
        overstock: flags?.overstock ?? 0,
        normal: flags?.normal ?? 0,
      };
    });
  }, [summary]);

  const maxSuggestedUnits = React.useMemo(() => {
    if (familyRows.length === 0) return 1;
    return Math.max(1, ...familyRows.map((r) => r.suggested_units));
  }, [familyRows]);

  function renderHeaderDescription(): React.ReactNode {
    if (!summary) {
      return "Loading daily inventory and forecast summary.";
    }
    if (!summary.latest_run) {
      return `No forecast has been run for ${businessDateText} yet.`;
    }
    const pending = summary.recommendations.by_status.pending;
    const stockout = summary.recommendations.by_risk_flag.stockout;
    const expiry = summary.recommendations.by_risk_flag.expiry;

    if (pending === 0) {
      return (
        <>
          Nothing is waiting for a decision.{" "}
          <span className="num-tabular font-semibold text-ink">{stockout}</span>{" "}
          {stockout === 1 ? "item" : "items"} may run out and{" "}
          <span className="num-tabular font-semibold text-ink">{expiry}</span>{" "}
          may expire.
        </>
      );
    }

    return (
      <>
        <span className="num-tabular font-semibold text-ink">{pending}</span>{" "}
        {pending === 1 ? "suggestion is" : "suggestions are"} waiting for a
        decision.{" "}
        <span className="num-tabular font-semibold text-ink">{stockout}</span>{" "}
        {stockout === 1 ? "item" : "items"} may run out and{" "}
        <span className="num-tabular font-semibold text-ink">{expiry}</span> may
        expire.
      </>
    );
  }

  return (
    <div className="max-w-[1040px] space-y-10 pb-12">
      <PageHeader
        title="Dashboard"
        description={renderHeaderDescription()}
        actions={
          canAct ? (
            <Button
              variant="primary"
              disabled={loading || isRunActive}
              onClick={() => setConfirmOpen(true)}
            >
              <RefreshCw
                className={runningForecast ? "size-4 animate-spin" : "size-4"}
                strokeWidth={1.5}
              />
              {runningForecast ? "Running forecast..." : "Run forecast"}
            </Button>
          ) : undefined
        }
      />

      {runningForecast || summary?.running_run ? (
        <div
          role="status"
          className="border border-line border-l-[3px] border-l-kale bg-paper px-4 py-3 text-sm text-ink"
        >
          Forecast is running for {businessDateText}. This may take up to 30
          seconds.
        </div>
      ) : null}

      {runError ? (
        <ErrorNotice title={runError.title} detail={runError.detail} />
      ) : null}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
        </div>
      ) : loadError ? (
        <ErrorNotice
          title={loadError.title}
          detail={loadError.detail}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadSummary()}
            >
              Retry
            </Button>
          }
        />
      ) : summary ? (
        <>
          {!summary.latest_run && !isRunActive ? (
            <EmptyState
              title="No forecast yet"
              guidance={
                canAct
                  ? `Run a forecast for ${businessDateText} to generate demand forecasts and replenishment suggestions.`
                  : `No forecast has been run for ${businessDateText} yet. Ask an inventory manager or administrator to run one.`
              }
              action={
                canAct ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setConfirmOpen(true)}
                  >
                    Run forecast
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          {summary.latest_run ? (
            <section className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-ink">
                  By product family
                </h2>
                <p className="mt-1 max-w-[70ch] text-sm text-muted">
                  Select a product family to open its replenishment suggestions.
                </p>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Family</TableHead>
                    <TableHead className="text-right">Suggested units</TableHead>
                    <TableHead>Items flagged</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {familyRows.map((row) => {
                    const barPct = Math.max(
                      0,
                      Math.min(100, (row.suggested_units / maxSuggestedUnits) * 100)
                    );
                    const hasFlags =
                      row.stockout > 0 || row.expiry > 0 || row.overstock > 0;
                    return (
                      <TableRow
                        key={row.family}
                        tabIndex={0}
                        className="cursor-pointer focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-[-2px]"
                        onClick={() =>
                          router.push(
                            `/recommendations?family=${encodeURIComponent(row.family)}`
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            router.push(
                              `/recommendations?family=${encodeURIComponent(row.family)}`
                            );
                          }
                        }}
                      >
                        <TableCell className="font-medium text-ink">
                          {familyLabel(row.family)}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-3">
                            <div
                              aria-hidden="true"
                              className="h-2 w-28 bg-line/40"
                            >
                              <div
                                className="h-full bg-kale"
                                style={{ width: `${barPct}%` }}
                              />
                            </div>
                            <div className="w-20">
                              <NumberCell
                                value={row.suggested_units}
                                fixedDecimals={0}
                              />
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {hasFlags ? (
                            <div className="flex flex-wrap items-center gap-4">
                              {row.stockout > 0 ? (
                                <FlagMark
                                  flag="stockout"
                                  neutralText
                                  label={`${row.stockout} stockout`}
                                />
                              ) : null}
                              {row.expiry > 0 ? (
                                <FlagMark
                                  flag="expiry"
                                  neutralText
                                  label={`${row.expiry} expiry`}
                                />
                              ) : null}
                              {row.overstock > 0 ? (
                                <FlagMark
                                  flag="overstock"
                                  neutralText
                                  label={`${row.overstock} overstock`}
                                />
                              ) : null}
                            </div>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </section>
          ) : null}

          <section className="space-y-4 border-t border-line pt-8">
            <h2 className="text-lg font-semibold text-ink">Stock today</h2>
            <div className="divide-y divide-line border-y border-line bg-paper">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-sm text-ink">In stock and sellable</span>
                <div className="w-36">
                  <NumberCell
                    value={summary.stock.usable_total}
                    fixedDecimals={1}
                    unit="units"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-sm text-ink">Expiring within 2 days</span>
                <div className="w-36">
                  <NumberCell
                    value={summary.stock.expiring_soon_total}
                    fixedDecimals={1}
                    unit="units"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                {summary.stock.expired_on_shelf_total > 0 ? (
                  <FlagMark
                    flag="expiry"
                    label="Expired but still on shelf"
                  />
                ) : (
                  <span className="text-sm text-ink">
                    Expired but still on shelf
                  </span>
                )}
                <div className="w-36">
                  <NumberCell
                    value={summary.stock.expired_on_shelf_total}
                    fixedDecimals={1}
                    unit="units"
                  />
                </div>
              </div>
            </div>
          </section>

          {summary.latest_run ? (
            <section className="space-y-2 border-t border-line pt-8">
              <h2 className="text-lg font-semibold text-ink">
                Last forecast run
              </h2>
              <p className="max-w-[70ch] text-sm text-ink">
                Completed{" "}
                <span className="font-medium">
                  {formatDateTime(
                    summary.latest_run.finished_at ??
                      summary.latest_run.started_at
                  )}
                </span>{" "}
                with status{" "}
                <span className="font-medium text-kale">
                  {summary.latest_run.status}
                </span>
                . Generated{" "}
                <span className="num-tabular font-semibold">
                  {summary.latest_run.series_count}
                </span>{" "}
                store and product suggestions, with{" "}
                <span className="num-tabular font-semibold">
                  {summary.latest_run.skipped_count}
                </span>{" "}
                skipped.
              </p>
              <p className="max-w-[70ch] text-[length:var(--text-compact)] text-muted">
                Skipped items have no sales history yet, so no suggestion is made
                for them.
              </p>
            </section>
          ) : null}
        </>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run forecast</DialogTitle>
            <DialogDescription>
              Generate demand forecasts and replenishment suggestions for{" "}
              {businessDateText}. Any pending suggestions from an earlier
              forecast will be replaced.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void handleRunForecast()}>
              Run forecast
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
