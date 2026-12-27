"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useSession } from "@/components/layout/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { FlagMark } from "@/components/shared/flag-mark";
import { StatusText } from "@/components/shared/status-text";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell, formatNumber } from "@/components/shared/number-cell";
import { StockGauge } from "@/components/shared/stock-gauge";
import { RecommendationSheet } from "@/app/(app)/recommendations/recommendation-sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel, Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useToast } from "@/components/ui/toast";
import { formatApiError, proxyFetch } from "@/lib/api";
import { downloadProxyCsv } from "@/lib/download";
import {
  familyLabel,
  formatPoNumber,
  productLabel,
  productTableParts,
  storeLabel,
  storeShortLabel,
} from "@/lib/format";
import type {
  BulkApproveResponse,
  DashboardSummary,
  PaginatedResponse,
  RecommendationItem,
  Store,
} from "@/types/api";

type SortBy =
  | "store"
  | "product"
  | "in_stock"
  | "suggested_order"
  | "risk_flag"
  | "status";
type SortDir = "asc" | "desc";

const STATUS_LABELS: Record<string, string> = {
  all: "All statuses",
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
};

const FLAG_LABELS: Record<string, string> = {
  all: "All flags",
  stockout: "Stockout",
  expiry: "Expiry",
  overstock: "Overstock",
  normal: "Normal",
};

export function RecommendationsView() {
  const searchParams = useSearchParams();
  const { businessDate, canAct } = useSession();
  const { add: addToast } = useToast();

  const [stores, setStores] = React.useState<Store[]>([]);
  const [families, setFamilies] = React.useState<string[]>([]);

  const [storeFilter, setStoreFilter] = React.useState<string>(
    searchParams.get("store_id") ?? "all"
  );
  const [familyFilter, setFamilyFilter] = React.useState<string>(
    searchParams.get("family") ?? "all"
  );
  const [statusFilter, setStatusFilter] = React.useState<string>(
    searchParams.get("status") ?? "pending"
  );
  const [flagFilter, setFlagFilter] = React.useState<string>(
    searchParams.get("risk_flag") ?? "all"
  );
  const [searchInput, setSearchInput] = React.useState<string>(
    searchParams.get("q") ?? ""
  );
  const [debouncedQuery, setDebouncedQuery] = React.useState<string>(
    searchParams.get("q") ?? ""
  );

  const [sortBy, setSortBy] = React.useState<SortBy>("risk_flag");
  const [sortDir, setSortDir] = React.useState<SortDir>("asc");
  const [page, setPage] = React.useState<number>(1);
  const limit = 20;

  const [items, setItems] = React.useState<RecommendationItem[]>([]);
  const [total, setTotal] = React.useState<number>(0);
  const [runId, setRunId] = React.useState<number | null | undefined>(undefined);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [selectedIds, setSelectedIds] = React.useState<Set<number>>(new Set());
  const [bulkApproving, setBulkApproving] = React.useState<boolean>(false);
  const [bulkSkipped, setBulkSkipped] = React.useState<
    Array<{ id: number; reason: string }>
  >([]);

  const [activeRecId, setActiveRecId] = React.useState<number | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState<boolean>(false);
  const [reloadTick, setReloadTick] = React.useState<number>(0);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  React.useEffect(() => {
    let active = true;
    Promise.all([
      proxyFetch<Store[]>("/stores"),
      proxyFetch<DashboardSummary>("/dashboard/summary"),
    ])
      .then(([storesData, summaryData]) => {
        if (!active) return;
        setStores(storesData);
        const famList = summaryData.recommendations.units_by_family
          .map((u) => u.family)
          .sort((a, b) => a.localeCompare(b));
        setFamilies(famList);
      })
      .catch(() => {
        // Filter metadata failure is non-fatal; main list reports errors if API is down
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(limit));
    params.set("sort_by", sortBy);
    params.set("sort_dir", sortDir);
    if (storeFilter !== "all") params.set("store_id", storeFilter);
    if (familyFilter !== "all") params.set("family", familyFilter);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (flagFilter !== "all") params.set("risk_flag", flagFilter);
    if (debouncedQuery) params.set("q", debouncedQuery);

    proxyFetch<PaginatedResponse<RecommendationItem>>(
      `/recommendations?${params.toString()}`
    )
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setTotal(res.total);
        setRunId(res.run_id ?? null);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load recommendations"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    page,
    sortBy,
    sortDir,
    storeFilter,
    familyFilter,
    statusFilter,
    flagFilter,
    debouncedQuery,
    reloadTick,
  ]);

  const triggerReload = React.useCallback(() => {
    setLoading(true);
    setReloadTick((t) => t + 1);
  }, []);

  const activeRec = React.useMemo(
    () => items.find((r) => r.id === activeRecId) ?? null,
    [items, activeRecId]
  );

  const pendingOnPage = React.useMemo(
    () => items.filter((r) => r.status === "pending"),
    [items]
  );

  const storeLabelMap = React.useMemo(() => {
    const map = new Map<string, string>();
    map.set("all", "All stores");
    for (const s of stores) {
      map.set(String(s.id), storeLabel(s));
    }
    return map;
  }, [stores]);

  function toggleSort(column: SortBy) {
    setLoading(true);
    if (sortBy === column) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(column);
      setSortDir("asc");
    }
    setPage(1);
  }

  function resetFilters() {
    setLoading(true);
    setStoreFilter("all");
    setFamilyFilter("all");
    setStatusFilter("pending");
    setFlagFilter("all");
    setSearchInput("");
    setDebouncedQuery("");
    setPage(1);
    setSelectedIds(new Set());
  }

  const hasNonDefaultFilters =
    storeFilter !== "all" ||
    familyFilter !== "all" ||
    statusFilter !== "pending" ||
    flagFilter !== "all" ||
    searchInput.trim() !== "";

  function toggleRowSelection(id: number, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectAllPendingOnPage() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of pendingOnPage) {
        next.add(row.id);
      }
      return next;
    });
  }

  async function handleBulkApprove() {
    if (selectedIds.size === 0) return;
    setBulkApproving(true);
    setBulkSkipped([]);
    try {
      const res = await proxyFetch<BulkApproveResponse>(
        "/recommendations/bulk-approve",
        {
          method: "POST",
          body: JSON.stringify({ ids: Array.from(selectedIds) }),
        }
      );
      setSelectedIds(new Set());
      setBulkSkipped(res.skipped);
      addToast({
        title: "Approved",
        description:
          res.skipped.length > 0
            ? `Approved ${res.approved.length} suggestions (${res.skipped.length} skipped).`
            : `Approved ${res.approved.length} suggestions.`,
      });
      triggerReload();
    } catch (err) {
      const formatted = formatApiError(err, "Could not approve selected items");
      addToast({
        title: formatted.title,
        description: formatted.detail,
        type: "error",
      });
    } finally {
      setBulkApproving(false);
    }
  }

  function handleRowUpdated(
    updated: Partial<RecommendationItem> & { id: number }
  ) {
    setItems((prev) =>
      prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row))
    );
    if (updated.status && updated.status !== "pending") {
      setSelectedIds((prev) => {
        if (!prev.has(updated.id)) return prev;
        const next = new Set(prev);
        next.delete(updated.id);
        return next;
      });
    }
  }

  function renderSortHeader(label: string, column: SortBy, alignRight = false) {
    const active = sortBy === column;
    return (
      <button
        type="button"
        onClick={() => toggleSort(column)}
        className={`inline-flex items-center gap-1 text-[length:var(--text-compact)] font-medium transition-colors hover:text-ink outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2 ${
          active ? "text-ink" : "text-muted"
        } ${alignRight ? "ml-auto" : ""}`}
      >
        <span>{label}</span>
        {active ? (
          sortDir === "asc" ? (
            <ArrowUp className="size-4" strokeWidth={1.5} />
          ) : (
            <ArrowDown className="size-4" strokeWidth={1.5} />
          )
        ) : null}
      </button>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const rangeStart = total === 0 ? 0 : (page - 1) * limit + 1;
  const rangeEnd = Math.min(total, page * limit);

  return (
    <div className="max-w-[1240px] space-y-6 pb-12">
      <PageHeader
        title="Recommendations"
        description="Review daily replenishment suggestions, inspect demand ranges, and approve or adjust quantities."
        actions={
          canAct ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const params = new URLSearchParams();
                if (storeFilter !== "all") params.set("store_id", storeFilter);
                if (familyFilter !== "all") params.set("family", familyFilter);
                if (statusFilter !== "all") params.set("status", statusFilter);
                if (flagFilter !== "all") params.set("risk_flag", flagFilter);
                if (debouncedQuery) params.set("q", debouncedQuery);
                params.set("sort_by", sortBy);
                params.set("sort_dir", sortDir);
                const datePart = (businessDate ?? "2017-07-18").slice(0, 10);
                void downloadProxyCsv(
                  `/recommendations/export?${params.toString()}`,
                  `fresh-inventory_recommendations_${datePart}.csv`
                ).catch((err) => {
                  const formatted = formatApiError(err, "Could not export CSV");
                  addToast({
                    title: formatted.title,
                    description: formatted.detail,
                    type: "error",
                  });
                });
              }}
            >
              Export CSV
            </Button>
          ) : undefined
        }
      />

      {/* Filter bar */}
      <div className="border border-line bg-paper p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <Field>
            <FieldLabel>Store</FieldLabel>
            <Select
              value={storeFilter}
              onValueChange={(v) => {
                if (!v) return;
                setLoading(true);
                setStoreFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {(v: string) => storeLabelMap.get(v) ?? "All stores"}
                </SelectValue>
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
            <FieldLabel>Product family</FieldLabel>
            <Select
              value={familyFilter}
              onValueChange={(v) => {
                if (!v) return;
                setLoading(true);
                setFamilyFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {(v: string) =>
                    v === "all" ? "All families" : familyLabel(v)
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All families</SelectItem>
                {families.map((fam) => (
                  <SelectItem key={fam} value={fam}>
                    {familyLabel(fam)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel>Status</FieldLabel>
            <Select
              value={statusFilter}
              onValueChange={(v) => {
                if (!v) return;
                setLoading(true);
                setStatusFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {(v: string) => STATUS_LABELS[v] ?? v}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel>Flag</FieldLabel>
            <Select
              value={flagFilter}
              onValueChange={(v) => {
                if (!v) return;
                setLoading(true);
                setFlagFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {(v: string) => FLAG_LABELS[v] ?? v}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All flags</SelectItem>
                <SelectItem value="stockout">Stockout</SelectItem>
                <SelectItem value="expiry">Expiry</SelectItem>
                <SelectItem value="overstock">Overstock</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="rec-search">Search item</FieldLabel>
            <Input
              id="rec-search"
              placeholder="Search SKU or name"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </Field>
        </div>

        {hasNonDefaultFilters ? (
          <div className="mt-3 flex justify-end border-t border-line pt-3">
            <Button variant="quiet" size="sm" onClick={resetFilters}>
              Reset filters
            </Button>
          </div>
        ) : null}
      </div>

      {/* Bulk action bar & skipped notice */}
      {canAct && selectedIds.size > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line border-l-[3px] border-l-kale bg-kale-soft px-4 py-2.5">
          <span className="num-tabular text-sm font-medium text-ink">
            {selectedIds.size}{" "}
            {selectedIds.size === 1 ? "suggestion" : "suggestions"} selected
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="quiet"
              size="sm"
              onClick={() => setSelectedIds(new Set())}
              disabled={bulkApproving}
            >
              Clear selection
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleBulkApprove()}
              disabled={bulkApproving}
            >
              {bulkApproving
                ? "Approving..."
                : `Approve selected (${selectedIds.size})`}
            </Button>
          </div>
        </div>
      ) : null}

      {bulkSkipped.length > 0 ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 border border-line border-l-[3px] border-l-expiry bg-paper px-4 py-3 text-[length:var(--text-compact)] text-ink"
        >
          <div>
            <p className="font-medium">
              {bulkSkipped.length}{" "}
              {bulkSkipped.length === 1 ? "item was" : "items were"} skipped
              during bulk approval
            </p>
            <ul className="mt-1 list-disc pl-5 text-muted">
              {bulkSkipped.map((item) => (
                <li key={item.id}>
                  Suggestion #{item.id}: {item.reason}
                </li>
              ))}
            </ul>
          </div>
          <Button
            variant="quiet"
            size="icon"
            aria-label="Dismiss skipped summary"
            onClick={() => setBulkSkipped([])}
          >
            <X className="size-4" strokeWidth={1.5} />
          </Button>
        </div>
      ) : null}

      {loadError ? (
        <ErrorNotice
          title={loadError.title}
          detail={loadError.detail}
          action={
            <Button variant="secondary" size="sm" onClick={triggerReload}>
              Retry
            </Button>
          }
        />
      ) : loading ? (
        <div className="space-y-3">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-3/4" />
        </div>
      ) : runId === null ? (
        <EmptyState
          title="No suggestions yet"
          guidance={
            canAct
              ? "Run a forecast from the Dashboard to generate daily replenishment suggestions."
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
      ) : items.length === 0 ? (
        <EmptyState
          title="No suggestions match these filters"
          guidance="Adjust your filters or reset to see all pending replenishment suggestions."
          action={
            hasNonDefaultFilters ? (
              <Button variant="secondary" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {canAct && pendingOnPage.length > 0 ? (
            <div className="flex items-center justify-between">
              <Button
                variant="secondary"
                size="sm"
                onClick={selectAllPendingOnPage}
              >
                Select all pending on this page
              </Button>
              <span className="num-tabular text-[length:var(--text-compact)] text-muted">
                Showing {rangeStart} to {rangeEnd} of {total}
              </span>
            </div>
          ) : (
            <div className="flex justify-end">
              <span className="num-tabular text-[length:var(--text-compact)] text-muted">
                Showing {rangeStart} to {rangeEnd} of {total}
              </span>
            </div>
          )}

          <div className="overflow-x-auto border border-line bg-paper">
            <table className="w-full border-collapse rounded-none text-left text-sm text-ink">
              <thead className="bg-paper">
                <tr>
                  {canAct ? (
                    <th className="sticky top-0 z-10 h-10 w-9 border-b border-line bg-paper px-2 max-lg:left-0 max-lg:z-20" />
                  ) : null}
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-left align-middle whitespace-nowrap">
                    {renderSortHeader("Store", "store")}
                  </th>
                  <th
                    className={`sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-left align-middle whitespace-nowrap max-lg:z-20 ${
                      canAct ? "max-lg:left-9" : "max-lg:left-0"
                    }`}
                  >
                    {renderSortHeader("Product", "product")}
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-right align-middle whitespace-nowrap">
                    {renderSortHeader("In stock", "in_stock", true)}
                  </th>
                  <th className="sticky top-0 z-10 hidden h-10 border-b border-line bg-paper px-2 text-right align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap xl:table-cell">
                    Expected demand
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-left align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Stock vs demand
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-right align-middle whitespace-nowrap">
                    {renderSortHeader("Suggested order", "suggested_order", true)}
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-left align-middle whitespace-nowrap">
                    {renderSortHeader("Flag", "risk_flag")}
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2 text-left align-middle whitespace-nowrap">
                    {renderSortHeader("Status", "status")}
                  </th>
                </tr>
              </thead>
              <TableBody>
                {items.map((row) => {
                  const isRowOpen = sheetOpen && activeRec?.id === row.id;
                  const recommendedQty = Number(row.recommendedQty);
                  const displayQty = Number(row.finalQty ?? row.recommendedQty);
                  const wasChanged =
                    row.finalQty !== null &&
                    Number(row.finalQty) !== recommendedQty;
                  const statusLabel =
                    row.status === "rejected"
                      ? "rejected"
                      : row.status === "approved"
                        ? row.purchase_order_id !== null
                          ? "ordered"
                          : "approved"
                        : "pending";
                  const fullStoreName = storeLabel(row.store);
                  const shortStoreName = storeShortLabel(row.store);
                  const productParts = productTableParts(row.product);

                  return (
                    <TableRow
                      key={row.id}
                      selected={isRowOpen}
                      className="h-[52px] cursor-pointer"
                      onClick={() => {
                        setActiveRecId(row.id);
                        setSheetOpen(true);
                      }}
                    >
                      {canAct ? (
                        <TableCell
                          className="w-9 px-2 py-1.5 max-lg:sticky max-lg:left-0 max-lg:z-10 max-lg:bg-paper group-hover:max-lg:bg-row-hover group-data-[selected=true]:max-lg:bg-kale-soft"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.status === "pending" ? (
                            <Checkbox
                              aria-label={`Select ${productLabel(row.product)} at ${fullStoreName}`}
                              checked={selectedIds.has(row.id)}
                              onCheckedChange={(checked) =>
                                toggleRowSelection(row.id, Boolean(checked))
                              }
                            />
                          ) : null}
                        </TableCell>
                      ) : null}
                      <TableCell className="px-2 py-1.5 text-[length:var(--text-compact)] text-ink whitespace-nowrap">
                        {shortStoreName !== fullStoreName ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <span className="cursor-default">
                                  {shortStoreName}
                                </span>
                              }
                            />
                            <TooltipContent>{fullStoreName}</TooltipContent>
                          </Tooltip>
                        ) : (
                          shortStoreName
                        )}
                      </TableCell>
                      <TableCell
                        className={`px-2 py-1.5 max-lg:sticky max-lg:z-10 max-lg:bg-paper group-hover:max-lg:bg-row-hover group-data-[selected=true]:max-lg:bg-kale-soft ${
                          canAct ? "max-lg:left-9" : "max-lg:left-0"
                        }`}
                      >
                        <div className="font-medium leading-tight text-ink whitespace-nowrap">
                          {productParts.title}
                        </div>
                        <div className="text-xs leading-tight text-muted whitespace-nowrap">
                          {productParts.subtitle}
                        </div>
                      </TableCell>
                      <TableCell className="px-2 py-1.5 whitespace-nowrap">
                        <NumberCell
                          value={Number(row.usableStock)}
                          fixedDecimals={1}
                        />
                      </TableCell>
                      <TableCell className="hidden px-2 py-1.5 whitespace-nowrap xl:table-cell">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="block cursor-help">
                                <NumberCell
                                  value={row.coverDemandP50}
                                  fixedDecimals={1}
                                />
                              </span>
                            }
                          />
                          <TooltipContent>
                            Expected demand over the next {row.coverDays}{" "}
                            {row.coverDays === 1 ? "day" : "days"}
                            {row.coverDemandP10 !== null &&
                            row.coverDemandP90 !== null
                              ? ` (likely range ${formatNumber(row.coverDemandP10)} to ${formatNumber(row.coverDemandP90)}).`
                              : "."}
                          </TooltipContent>
                        </Tooltip>
                      </TableCell>
                      <TableCell
                        className="px-2 py-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <StockGauge
                          responsiveCompact
                          inStock={Number(row.usableStock)}
                          suggestedOrder={displayQty}
                          demandP10={row.coverDemandP10}
                          demandP50={row.coverDemandP50}
                          demandP90={row.coverDemandP90}
                          orderUpTo={Number(row.orderUpToLevel)}
                        />
                      </TableCell>
                      <TableCell className="px-2 py-1.5 whitespace-nowrap">
                        <div className="font-semibold">
                          <NumberCell value={displayQty} fixedDecimals={0} />
                        </div>
                        {wasChanged ? (
                          <div className="num-tabular text-right text-xs text-muted">
                            Changed from{" "}
                            {formatNumber(recommendedQty, { fixedDecimals: 0 })}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-2 py-1.5 whitespace-nowrap">
                        <FlagMark flag={row.riskFlag} />
                      </TableCell>
                      <TableCell className="px-2 py-1.5 whitespace-nowrap">
                        <StatusText status={statusLabel} />
                        {row.purchase_order_id !== null ? (
                          <Link
                            href={`/purchase-orders/${row.purchase_order_id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="block text-xs font-medium text-kale underline underline-offset-2"
                          >
                            {formatPoNumber(row.purchase_order_id)}
                          </Link>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </table>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="num-tabular text-[length:var(--text-compact)] text-muted">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => {
                  setLoading(true);
                  setPage((p) => Math.max(1, p - 1));
                }}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => {
                  setLoading(true);
                  setPage((p) => Math.min(totalPages, p + 1));
                }}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      )}

      <RecommendationSheet
        recommendation={activeRec}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        canAct={canAct}
        onUpdated={handleRowUpdated}
        onConflictRefresh={triggerReload}
      />
    </div>
  );
}
