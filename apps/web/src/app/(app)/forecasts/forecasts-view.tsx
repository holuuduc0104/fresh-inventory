"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/components/layout/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { FlagMark } from "@/components/shared/flag-mark";
import { StatusText } from "@/components/shared/status-text";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell } from "@/components/shared/number-cell";
import { StockGauge } from "@/components/shared/stock-gauge";
import {
  ForecastChart,
  type ForecastChartPoint,
} from "@/components/shared/forecast-chart";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatApiError, proxyFetch } from "@/lib/api";
import {
  addDaysIso,
  formatBusinessDate,
  formatShortDate,
  productLabel,
} from "@/lib/format";
import type {
  DashboardSummary,
  DemandForecastRow,
  EffectiveProductParameters,
  PaginatedResponse,
  RecommendationItem,
  SalesHistoryResponse,
  Store,
} from "@/types/api";

async function fetchStoreRecommendations(
  storeId: number
): Promise<RecommendationItem[]> {
  const firstPage = await proxyFetch<PaginatedResponse<RecommendationItem>>(
    `/recommendations?store_id=${storeId}&page=1&limit=100`
  );
  if (firstPage.total <= firstPage.items.length) {
    return firstPage.items;
  }

  const totalPages = Math.ceil(firstPage.total / 100);
  const rest = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, idx) =>
      proxyFetch<PaginatedResponse<RecommendationItem>>(
        `/recommendations?store_id=${storeId}&page=${idx + 2}&limit=100`
      )
    )
  );
  return [firstPage.items, ...rest.map((r) => r.items)].flat();
}

export function ForecastsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canAct } = useSession();

  const initialUrlStoreRef = React.useRef(searchParams.get("store_id"));
  const initialUrlProductRef = React.useRef(searchParams.get("product_id"));

  const [stores, setStores] = React.useState<Store[]>([]);
  const [summary, setSummary] = React.useState<DashboardSummary | null>(null);
  const [initLoading, setInitLoading] = React.useState(true);
  const [initError, setInitError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [selectedStoreId, setSelectedStoreId] = React.useState<number | null>(
    null
  );
  const [storePairs, setStorePairs] = React.useState<RecommendationItem[]>([]);
  const [pairsLoading, setPairsLoading] = React.useState(false);

  const [productQuery, setProductQuery] = React.useState("");
  const [selectedProductId, setSelectedProductId] = React.useState<
    number | null
  >(null);

  const [forecasts, setForecasts] = React.useState<DemandForecastRow[]>([]);
  const [salesHistory, setSalesHistory] = React.useState<
    SalesHistoryResponse["items"]
  >([]);
  const [effectiveParams, setEffectiveParams] =
    React.useState<EffectiveProductParameters | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  React.useEffect(() => {
    let active = true;
    async function loadInitial() {
      setInitLoading(true);
      setInitError(null);
      try {
        const [storesData, summaryData] = await Promise.all([
          proxyFetch<Store[]>("/stores"),
          proxyFetch<DashboardSummary>("/dashboard/summary"),
        ]);
        if (!active) return;
        setStores(storesData);
        setSummary(summaryData);

        if (storesData.length > 0 && summaryData.latest_run) {
          const parsedUrlStore = initialUrlStoreRef.current
            ? Number(initialUrlStoreRef.current)
            : NaN;
          const matchedStore = storesData.find((s) => s.id === parsedUrlStore);
          setSelectedStoreId(matchedStore ? matchedStore.id : storesData[0].id);
        }
      } catch (err) {
        if (!active) return;
        setInitError(formatApiError(err, "Could not load forecasts"));
      } finally {
        if (active) setInitLoading(false);
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (!selectedStoreId || !summary?.latest_run) return;
    let active = true;
    async function loadPairs() {
      setDetailError(null);
      try {
        const items = await fetchStoreRecommendations(selectedStoreId!);
        if (!active) return;
        items.sort((a, b) =>
          productLabel(a.product).localeCompare(productLabel(b.product))
        );
        setStorePairs(items);

        const parsedUrlProduct = initialUrlProductRef.current
          ? Number(initialUrlProductRef.current)
          : NaN;
        initialUrlProductRef.current = null;
        const matched = items.find((i) => i.productId === parsedUrlProduct);
        setSelectedProductId(
          matched ? matched.productId : items[0]?.productId ?? null
        );
      } catch (err) {
        if (!active) return;
        setDetailError(formatApiError(err, "Could not load store products"));
      } finally {
        if (active) setPairsLoading(false);
      }
    }
    void loadPairs();
    return () => {
      active = false;
    };
  }, [selectedStoreId, summary?.latest_run]);

  const filteredPairs = React.useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return storePairs;
    return storePairs.filter(
      (item) =>
        productLabel(item.product).toLowerCase().includes(q) ||
        item.product.name.toLowerCase().includes(q) ||
        item.product.sku.toLowerCase().includes(q)
    );
  }, [storePairs, productQuery]);

  function handleProductQueryChange(nextQuery: string) {
    setProductQuery(nextQuery);
    const q = nextQuery.trim().toLowerCase();
    const matches = q
      ? storePairs.filter(
          (item) =>
            productLabel(item.product).toLowerCase().includes(q) ||
            item.product.name.toLowerCase().includes(q) ||
            item.product.sku.toLowerCase().includes(q)
        )
      : storePairs;
    if (matches.length > 0 && !matches.some((p) => p.productId === selectedProductId)) {
      setSelectedProductId(matches[0].productId);
    }
  }

  React.useEffect(() => {
    if (!selectedStoreId || !selectedProductId || !summary?.business_date) {
      return;
    }
    const targetUrl = `/forecasts?store_id=${selectedStoreId}&product_id=${selectedProductId}`;
    router.replace(targetUrl, { scroll: false });

    let active = true;
    async function loadDetail() {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const fromDate = addDaysIso(summary!.business_date, -59);
        const toDate = summary!.business_date;

        const [fcRes, shRes, paramsRes] = await Promise.all([
          proxyFetch<PaginatedResponse<DemandForecastRow>>(
            `/forecasts?store_id=${selectedStoreId}&product_id=${selectedProductId}&limit=20`
          ),
          proxyFetch<SalesHistoryResponse>(
            `/sales-history?store_id=${selectedStoreId}&product_id=${selectedProductId}&from=${fromDate}&to=${toDate}`
          ),
          proxyFetch<EffectiveProductParameters>(
            `/product-parameters/effective?product_id=${selectedProductId}&store_id=${selectedStoreId}`
          ),
        ]);
        if (!active) return;

        setForecasts(
          [...fcRes.items].sort((a, b) => a.horizonDays - b.horizonDays)
        );
        setSalesHistory(
          [...shRes.items].sort((a, b) => a.saleDate.localeCompare(b.saleDate))
        );
        setEffectiveParams(paramsRes);
      } catch (err) {
        if (!active) return;
        setDetailError(
          formatApiError(err, "Could not load demand forecast details")
        );
      } finally {
        if (active) setDetailLoading(false);
      }
    }
    void loadDetail();
    return () => {
      active = false;
    };
  }, [selectedStoreId, selectedProductId, summary, router]);

  const storeLabelMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const s of stores) {
      map.set(String(s.id), `${s.name} (${s.code})`);
    }
    return map;
  }, [stores]);

  const productLabelMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of storePairs) {
      map.set(String(p.productId), productLabel(p.product));
    }
    return map;
  }, [storePairs]);

  const activePair = React.useMemo(
    () => storePairs.find((p) => p.productId === selectedProductId) ?? null,
    [storePairs, selectedProductId]
  );

  const chartData = React.useMemo<ForecastChartPoint[]>(() => {
    if (!summary) return [];
    const businessIso = summary.business_date.slice(0, 10);

    const byDate = new Map<string, ForecastChartPoint>();

    for (const row of salesHistory) {
      const iso = row.saleDate.slice(0, 10);
      byDate.set(iso, {
        dateLabel: formatShortDate(iso),
        actual: Number(row.unitSales),
      });
    }

    if (!byDate.has(businessIso)) {
      byDate.set(businessIso, {
        dateLabel: formatShortDate(businessIso),
        actual: null,
      });
    }

    for (const fc of forecasts) {
      const iso = fc.targetDate.slice(0, 10);
      const existing = byDate.get(iso);
      byDate.set(iso, {
        ...(existing ?? { dateLabel: formatShortDate(iso) }),
        p50: Number(fc.p50),
        band: [Number(fc.p10), Number(fc.p90)],
      });
    }

    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, point]) => point);
  }, [salesHistory, forecasts, summary]);

  const businessDateShort = summary
    ? formatShortDate(summary.business_date)
    : "18 Jul";

  return (
    <div className="max-w-[1120px] space-y-8 pb-12">
      <PageHeader
        title="Forecasts"
        description="Review 60-day actual sales, 7-day demand expectations, and operating parameters for each store and item."
      />

      {initLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : initError ? (
        <ErrorNotice title={initError.title} detail={initError.detail} />
      ) : !summary?.latest_run ? (
        <EmptyState
          title="No forecasts available yet"
          guidance={
            canAct
              ? "Run a forecast from the Dashboard before inspecting item demand curves."
              : "No forecast has been run yet. Ask an inventory manager or administrator to run one."
          }
          action={
            canAct ? (
              <Link href="/dashboard">
                <Button variant="primary" size="sm">
                  Open dashboard
                </Button>
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="grid gap-4 border border-line bg-paper p-5 md:grid-cols-3">
            <Field>
              <FieldLabel>Store</FieldLabel>
              <Select
                value={selectedStoreId ? String(selectedStoreId) : ""}
                onValueChange={(val) => {
                  if (val) {
                    setPairsLoading(true);
                    setSelectedStoreId(Number(val));
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue>
                    {(val: string) => storeLabelMap.get(val) ?? "Select store"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {stores.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name} ({s.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="forecast-product-search">
                Search item
              </FieldLabel>
              <Input
                id="forecast-product-search"
                placeholder="Filter by SKU or item name"
                value={productQuery}
                onChange={(e) => handleProductQueryChange(e.target.value)}
              />
            </Field>

            <Field>
              <FieldLabel>Item</FieldLabel>
              <Select
                value={selectedProductId ? String(selectedProductId) : ""}
                onValueChange={(val) => {
                  if (val) setSelectedProductId(Number(val));
                }}
                disabled={pairsLoading || filteredPairs.length === 0}
              >
                <SelectTrigger>
                  <SelectValue>
                    {(val: string) =>
                      productLabelMap.get(val) ??
                      (pairsLoading ? "Loading items..." : "No matching item")
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {filteredPairs.map((item) => (
                    <SelectItem
                      key={item.productId}
                      value={String(item.productId)}
                    >
                      {productLabel(item.product)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          {detailError ? (
            <ErrorNotice title={detailError.title} detail={detailError.detail} />
          ) : null}

          {detailLoading || pairsLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-[280px] w-full" />
              <Skeleton className="h-48 w-full" />
            </div>
          ) : activePair && forecasts.length > 0 ? (
            <>
              <section className="space-y-4">
                <ForecastChart
                  title={`${productLabel(activePair.product)}, ${activePair.store.name}`}
                  data={chartData}
                  businessDateLabel={businessDateShort}
                />

                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="cursor-help underline decoration-line underline-offset-4">
                                Low
                              </span>
                            }
                          />
                          <TooltipContent>
                            Low demand (P10). Sales are expected to stay above
                            this level on 9 out of 10 days.
                          </TooltipContent>
                        </Tooltip>
                      </TableHead>
                      <TableHead className="text-right">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="cursor-help underline decoration-line underline-offset-4">
                                Expected
                              </span>
                            }
                          />
                          <TooltipContent>
                            Expected demand (P50). Typical daily demand forecast
                            for this item.
                          </TooltipContent>
                        </Tooltip>
                      </TableHead>
                      <TableHead className="text-right">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="cursor-help underline decoration-line underline-offset-4">
                                High
                              </span>
                            }
                          />
                          <TooltipContent>
                            High demand (P90). Demand is expected to fall between
                            the low and high values on 8 out of 10 days.
                          </TooltipContent>
                        </Tooltip>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {forecasts.map((fc) => (
                      <TableRow key={fc.id}>
                        <TableCell className="font-medium text-ink">
                          {formatBusinessDate(fc.targetDate)}
                        </TableCell>
                        <TableCell>
                          <NumberCell value={Number(fc.p10)} fixedDecimals={1} />
                        </TableCell>
                        <TableCell className="font-semibold">
                          <NumberCell value={Number(fc.p50)} fixedDecimals={1} />
                        </TableCell>
                        <TableCell>
                          <NumberCell value={Number(fc.p90)} fixedDecimals={1} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </section>

              {effectiveParams ? (
                <section className="space-y-3 border-t border-line pt-8">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <h2 className="text-lg font-semibold text-ink">
                      Operating parameters
                    </h2>
                    <span className="text-[length:var(--text-compact)] text-muted">
                      {effectiveParams.source === "store"
                        ? "Store setting"
                        : "Default setting"}
                    </span>
                  </div>
                  <div className="max-w-[640px] divide-y divide-line border border-line bg-paper text-sm text-ink">
                    <div className="px-4 py-3">
                      Delivery takes{" "}
                      <span className="num-tabular font-semibold">
                        {effectiveParams.leadTimeDays}
                      </span>{" "}
                      {effectiveParams.leadTimeDays === 1 ? "day" : "days"}
                    </div>
                    <div className="px-4 py-3">
                      Shelf life{" "}
                      <span className="num-tabular font-semibold">
                        {effectiveParams.shelfLifeDays}
                      </span>{" "}
                      {effectiveParams.shelfLifeDays === 1 ? "day" : "days"}
                    </div>
                    <div className="px-4 py-3">
                      Order in multiples of{" "}
                      <span className="num-tabular font-semibold">
                        {effectiveParams.orderMultiple}
                      </span>
                    </div>
                  </div>
                </section>
              ) : null}

              <section className="space-y-4 border-t border-line pt-8">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h2 className="text-lg font-semibold text-ink">
                    Current suggestion
                  </h2>
                  <Link
                    href={`/recommendations?store_id=${selectedStoreId}&q=${encodeURIComponent(activePair.product.sku)}`}
                  >
                    <Button variant="secondary" size="sm">
                      Open in recommendations
                    </Button>
                  </Link>
                </div>

                <div className="border border-line bg-paper p-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-4">
                    <div>
                      <p className="text-base font-semibold text-ink">
                        Suggested order:{" "}
                        <span className="num-tabular">
                          {Number(
                            activePair.finalQty ?? activePair.recommendedQty
                          )}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[length:var(--text-compact)] text-muted">
                        Next {activePair.coverDays}{" "}
                        {activePair.coverDays === 1 ? "day" : "days"}
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      <FlagMark flag={activePair.riskFlag} />
                      <StatusText
                        status={
                          activePair.status === "rejected"
                            ? "rejected"
                            : activePair.status === "approved"
                              ? "approved"
                              : "pending"
                        }
                      />
                    </div>
                  </div>

                  <div className="py-5">
                    <StockGauge
                      variant="large"
                      inStock={Number(activePair.usableStock)}
                      suggestedOrder={Number(
                        activePair.finalQty ?? activePair.recommendedQty
                      )}
                      demandP10={activePair.coverDemandP10}
                      demandP50={activePair.coverDemandP50}
                      demandP90={activePair.coverDemandP90}
                      orderUpTo={Number(activePair.orderUpToLevel)}
                    />
                  </div>

                  <p className="max-w-[70ch] border-t border-line pt-4 text-sm text-ink">
                    {activePair.explanation}
                  </p>
                </div>
              </section>
            </>
          ) : (
            <EmptyState
              title="No matching items"
              guidance="Clear the search box or pick another store to view its demand forecast."
              action={
                productQuery ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setProductQuery("")}
                  >
                    Clear search
                  </Button>
                ) : undefined
              }
            />
          )}
        </>
      )}
    </div>
  );
}
