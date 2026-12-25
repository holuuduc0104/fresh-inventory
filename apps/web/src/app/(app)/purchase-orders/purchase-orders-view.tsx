"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useSession } from "@/components/layout/session-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell, formatNumber } from "@/components/shared/number-cell";
import { PageHeader } from "@/components/shared/page-header";
import { StatusText } from "@/components/shared/status-text";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel, Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatApiError, proxyFetch } from "@/lib/api";
import { downloadProxyCsv } from "@/lib/download";
import {
  diffDaysIso,
  formatBusinessDate,
  formatDaysUntil,
  productLabel,
  storeLabel,
  storeShortLabel,
} from "@/lib/format";
import type {
  DashboardSummary,
  PaginatedResponse,
  PurchaseOrderDetail,
  PurchaseOrderListItem,
  PurchaseOrderStatus,
  PurchaseOrdersReadyResponse,
  ReadyPurchaseOrderGroup,
  Store,
} from "@/types/api";

const PAGE_LIMIT = 20;

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "ordered", label: "Ordered" },
  { value: "partially_received", label: "Partly received" },
  { value: "received", label: "Received" },
  { value: "cancelled", label: "Cancelled" },
];

function mapOrderStatusForText(
  status: PurchaseOrderStatus
): "ordered" | "partially_received" | "received" | "cancelled" | "pending" {
  switch (status) {
    case "ordered":
      return "ordered";
    case "partially_received":
      return "partially_received";
    case "received":
      return "received";
    case "cancelled":
      return "cancelled";
    default:
      return "pending";
  }
}

export function PurchaseOrdersView() {
  const router = useRouter();
  const { businessDate, canAct, canManageOrders } = useSession();
  const { add: addToast } = useToast();

  const [stores, setStores] = React.useState<Store[]>([]);
  const [readyData, setReadyData] =
    React.useState<PurchaseOrdersReadyResponse | null>(null);
  const [summaryMeta, setSummaryMeta] = React.useState<{
    staleForecast: boolean;
    hasRun: boolean;
    approvedCount: number;
  }>({ staleForecast: false, hasRun: false, approvedCount: 0 });
  const [readyLoading, setReadyLoading] = React.useState(true);
  const [readyError, setReadyError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  // Orders list & filters
  const [orders, setOrders] = React.useState<PurchaseOrderListItem[]>([]);
  const [ordersTotal, setOrdersTotal] = React.useState(0);
  const [ordersPage, setOrdersPage] = React.useState(1);
  const [ordersLoading, setOrdersLoading] = React.useState(true);
  const [ordersError, setOrdersError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [storeFilter, setStoreFilter] = React.useState("all");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [fromFilter, setFromFilter] = React.useState("");
  const [toFilter, setToFilter] = React.useState("");
  const [reloadTick, setReloadTick] = React.useState(0);

  // Review sheet & creation dialogs
  const [reviewGroup, setReviewGroup] =
    React.useState<ReadyPurchaseOrderGroup | null>(null);
  const [confirmGroup, setConfirmGroup] =
    React.useState<ReadyPurchaseOrderGroup | null>(null);
  const [creatingSingle, setCreatingSingle] = React.useState(false);
  const [actionError, setActionError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [confirmAllOpen, setConfirmAllOpen] = React.useState(false);
  const [bulkProgress, setBulkProgress] = React.useState<{
    running: boolean;
    current: number;
    total: number;
  } | null>(null);
  const [bulkResult, setBulkResult] = React.useState<{
    created: Array<{ id: number; po_number: string; storeName: string }>;
    errors: Array<{ storeName: string; deliveryDate: string; message: string }>;
  } | null>(null);

  React.useEffect(() => {
    let active = true;
    proxyFetch<Store[]>("/stores")
      .then((data) => {
        if (active) setStores(data);
      })
      .catch(() => {
        // Non-fatal: filters fall back to showing All stores
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    let active = true;
    Promise.all([
      proxyFetch<PurchaseOrdersReadyResponse>("/purchase-orders/ready"),
      proxyFetch<DashboardSummary>("/dashboard/summary"),
    ])
      .then(([ready, summary]) => {
        if (!active) return;
        setReadyData(ready);
        setSummaryMeta({
          staleForecast: Boolean(summary.stale_forecast),
          hasRun: summary.latest_run !== null,
          approvedCount: summary.recommendations.by_status.approved ?? 0,
        });
        setReadyError(null);
      })
      .catch((err) => {
        if (!active) return;
        setReadyError(formatApiError(err, "Could not load ready-to-order groups"));
      })
      .finally(() => {
        if (active) setReadyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  React.useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set("page", String(ordersPage));
    params.set("limit", String(PAGE_LIMIT));
    if (storeFilter !== "all") params.set("store_id", storeFilter);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (fromFilter) params.set("from", fromFilter);
    if (toFilter) params.set("to", toFilter);

    proxyFetch<PaginatedResponse<PurchaseOrderListItem>>(
      `/purchase-orders?${params.toString()}`
    )
      .then((res) => {
        if (!active) return;
        setOrders(res.items);
        setOrdersTotal(res.total);
        setOrdersError(null);
      })
      .catch((err) => {
        if (!active) return;
        setOrdersError(formatApiError(err, "Could not load purchase orders"));
      })
      .finally(() => {
        if (active) setOrdersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ordersPage, storeFilter, statusFilter, fromFilter, toFilter, reloadTick]);

  function refreshAll() {
    setReadyLoading(true);
    setOrdersLoading(true);
    setReloadTick((t) => t + 1);
  }

  function resetFilters() {
    setStoreFilter("all");
    setStatusFilter("all");
    setFromFilter("");
    setToFilter("");
    setOrdersPage(1);
    setOrdersLoading(true);
  }

  async function handleCreateSingleOrder(group: ReadyPurchaseOrderGroup) {
    setCreatingSingle(true);
    setActionError(null);
    try {
      const created = await proxyFetch<PurchaseOrderDetail>("/purchase-orders", {
        method: "POST",
        body: JSON.stringify({
          store_id: group.store_id,
          recommendation_ids: group.recommendation_ids,
        }),
      });
      setConfirmGroup(null);
      setReviewGroup(null);
      addToast({
        title: `Order ${created.po_number} created`,
        description: (
          <Link
            href={`/purchase-orders/${created.id}`}
            className="font-medium text-kale underline underline-offset-2"
          >
            View order
          </Link>
        ),
      });
      refreshAll();
    } catch (err) {
      setConfirmGroup(null);
      setActionError(formatApiError(err, "Could not create purchase order"));
      refreshAll();
    } finally {
      setCreatingSingle(false);
    }
  }

  async function handleCreateAllOrders() {
    const groups = readyData?.groups ?? [];
    if (groups.length === 0) return;

    setConfirmAllOpen(false);
    setActionError(null);
    setBulkResult(null);
    setBulkProgress({ running: true, current: 0, total: groups.length });

    const created: Array<{ id: number; po_number: string; storeName: string }> =
      [];
    const errors: Array<{
      storeName: string;
      deliveryDate: string;
      message: string;
    }> = [];

    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      setBulkProgress({ running: true, current: i + 1, total: groups.length });
      try {
        const po = await proxyFetch<PurchaseOrderDetail>("/purchase-orders", {
          method: "POST",
          body: JSON.stringify({
            store_id: g.store_id,
            recommendation_ids: g.recommendation_ids,
          }),
        });
        created.push({
          id: po.id,
          po_number: po.po_number,
          storeName: storeLabel(g.store),
        });
      } catch (err) {
        const formatted = formatApiError(err, "Could not create order");
        errors.push({
          storeName: storeLabel(g.store),
          deliveryDate: formatBusinessDate(g.expected_delivery_date),
          message: formatted.detail,
        });
      }
    }

    setBulkProgress(null);
    setBulkResult({ created, errors });
    if (created.length > 0) {
      addToast({
        title: `${created.length} ${created.length === 1 ? "order" : "orders"} created`,
        description:
          errors.length > 0
            ? `${errors.length} ${errors.length === 1 ? "group" : "groups"} failed.`
            : "All ready groups have been converted to purchase orders.",
      });
    }
    refreshAll();
  }

  const readyGroups = readyData?.groups ?? [];
  const totalReadyItems = readyGroups.reduce((sum, g) => sum + g.item_count, 0);
  const totalReadyUnits = readyGroups.reduce(
    (sum, g) => sum + g.total_quantity,
    0
  );
  const totalPages = Math.max(1, Math.ceil(ordersTotal / PAGE_LIMIT));
  const rangeStart = ordersTotal === 0 ? 0 : (ordersPage - 1) * PAGE_LIMIT + 1;
  const rangeEnd = Math.min(ordersTotal, ordersPage * PAGE_LIMIT);
  const hasFilters =
    storeFilter !== "all" ||
    statusFilter !== "all" ||
    fromFilter !== "" ||
    toFilter !== "";

  const selectedStoreLabel =
    storeFilter === "all"
      ? "All stores"
      : (() => {
          const match = stores.find((s) => String(s.id) === storeFilter);
          return match ? storeLabel(match) : `Store ${storeFilter}`;
        })();
  const selectedStatusLabel =
    STATUS_OPTIONS.find((opt) => opt.value === statusFilter)?.label ??
    "All statuses";

  function relativeDaysFor(deliveryIso: string, fallbackLeadTime: number) {
    if (businessDate) {
      return diffDaysIso(businessDate, deliveryIso);
    }
    return fallbackLeadTime;
  }

  return (
    <div className="max-w-[1160px] space-y-10 pb-12">
      <PageHeader
        title="Purchase orders"
        description={
          readyGroups.length > 0 ? (
            <>
              <span className="num-tabular font-semibold text-ink">
                {readyGroups.length}
              </span>{" "}
              {readyGroups.length === 1 ? "delivery group is" : "delivery groups are"}{" "}
              ready to order ({totalReadyItems}{" "}
              {totalReadyItems === 1 ? "item" : "items"},{" "}
              {formatNumber(totalReadyUnits, { fixedDecimals: 0 })} units).
            </>
          ) : (
            "Create purchase orders from approved suggestions and track deliveries."
          )
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const params = new URLSearchParams();
              if (storeFilter !== "all") params.set("store_id", storeFilter);
              if (statusFilter !== "all") params.set("status", statusFilter);
              if (fromFilter) params.set("from", fromFilter);
              if (toFilter) params.set("to", toFilter);
              const qs = params.toString();
              const datePart = (businessDate ?? "2017-07-18").slice(0, 10);
              void downloadProxyCsv(
                `/purchase-orders/export${qs ? `?${qs}` : ""}`,
                `fresh-inventory_purchase-orders_${datePart}.csv`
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
        }
      />

      {summaryMeta.staleForecast && summaryMeta.hasRun ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 border border-line border-l-[3px] border-l-expiry bg-paper px-4 py-3 text-sm text-ink"
        >
          <span>
            These suggestions are from an earlier day. Run a new forecast first.
          </span>
          {canAct ? (
            <Link href="/dashboard">
              <Button variant="secondary" size="sm">
                Open dashboard
              </Button>
            </Link>
          ) : null}
        </div>
      ) : null}

      {actionError ? (
        <ErrorNotice title={actionError.title} detail={actionError.detail} />
      ) : null}

      {bulkProgress?.running ? (
        <div
          role="status"
          className="border border-line border-l-[3px] border-l-kale bg-paper px-4 py-3 text-sm text-ink"
        >
          Creating order {bulkProgress.current} of {bulkProgress.total}...
        </div>
      ) : null}

      {bulkResult ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 border border-line border-l-[3px] border-l-kale bg-paper px-4 py-3 text-sm text-ink"
        >
          <div className="space-y-2">
            <p className="font-medium">
              Created {bulkResult.created.length}{" "}
              {bulkResult.created.length === 1 ? "order" : "orders"}
              {bulkResult.errors.length > 0
                ? ` (${bulkResult.errors.length} failed)`
                : "."}
            </p>
            {bulkResult.created.length > 0 ? (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[length:var(--text-compact)]">
                {bulkResult.created.map((po) => (
                  <Link
                    key={po.id}
                    href={`/purchase-orders/${po.id}`}
                    className="font-medium text-kale underline underline-offset-2"
                  >
                    {po.po_number} ({po.storeName})
                  </Link>
                ))}
              </div>
            ) : null}
            {bulkResult.errors.length > 0 ? (
              <ul className="list-disc pl-5 text-[length:var(--text-compact)] text-stockout">
                {bulkResult.errors.map((err, idx) => (
                  <li key={`${err.storeName}-${idx}`}>
                    {err.storeName} ({err.deliveryDate}): {err.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <Button
            variant="quiet"
            size="icon"
            aria-label="Dismiss order creation summary"
            onClick={() => setBulkResult(null)}
          >
            <X className="size-4" strokeWidth={1.5} />
          </Button>
        </div>
      ) : null}

      {/* Ready to order section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">Ready to order</h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              Approved suggestions grouped by store and expected delivery date.
            </p>
          </div>
          {canManageOrders && readyGroups.length > 0 ? (
            <Button
              variant="primary"
              size="sm"
              disabled={creatingSingle || bulkProgress?.running}
              onClick={() => setConfirmAllOpen(true)}
            >
              Create all orders ({readyGroups.length})
            </Button>
          ) : null}
        </div>

        {readyLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : readyError ? (
          <ErrorNotice
            title={readyError.title}
            detail={readyError.detail}
            action={
              <Button variant="secondary" size="sm" onClick={refreshAll}>
                Retry
              </Button>
            }
          />
        ) : readyGroups.length === 0 ? (
          <EmptyState
            title="Nothing is ready to order"
            guidance={
              summaryMeta.approvedCount === 0
                ? "No suggestions have been approved yet. Approve suggestions on the Recommendations page before creating orders."
                : "All approved suggestions from the latest forecast have already been placed on purchase orders."
            }
            action={
              <Link href="/recommendations">
                <Button variant="secondary" size="sm">
                  Open recommendations
                </Button>
              </Link>
            }
          />
        ) : (
          <div className="space-y-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Store</TableHead>
                  <TableHead>Delivery on</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {readyGroups.map((group) => {
                  const days = relativeDaysFor(
                    group.expected_delivery_date,
                    group.lead_time_days
                  );
                  return (
                    <TableRow
                      key={`${group.store_id}-${group.expected_delivery_date}`}
                    >
                      <TableCell className="font-medium text-ink">
                        {storeLabel(group.store)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="text-ink">
                          {formatBusinessDate(group.expected_delivery_date)}
                        </span>
                        <span className="ml-2 text-[length:var(--text-compact)] text-muted">
                          {formatDaysUntil(days)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <NumberCell value={group.item_count} fixedDecimals={0} />
                      </TableCell>
                      <TableCell>
                        <NumberCell
                          value={group.total_quantity}
                          fixedDecimals={0}
                        />
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setReviewGroup(group)}
                          >
                            Review items
                          </Button>
                          {canManageOrders ? (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={
                                creatingSingle || bulkProgress?.running
                              }
                              onClick={() => setConfirmGroup(group)}
                            >
                              Create order
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {(readyData?.skipped_zero_qty_count ?? 0) > 0 ? (
              <p className="text-[length:var(--text-compact)] text-muted">
                {readyData?.skipped_zero_qty_count} approved{" "}
                {readyData?.skipped_zero_qty_count === 1 ? "line" : "lines"} with
                quantity 0 skipped automatically.
              </p>
            ) : null}
          </div>
        )}
      </section>

      {/* Orders section */}
      <section className="space-y-4 border-t border-line pt-8">
        <div>
          <h2 className="text-lg font-semibold text-ink">Orders</h2>
          <p className="mt-1 max-w-[70ch] text-sm text-muted">
            Select an order to view line items, receive goods, or cancel before
            receipt.
          </p>
        </div>

        <div className="border border-line bg-paper p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <Field>
              <FieldLabel htmlFor="po-store-filter">Store</FieldLabel>
              <Select
                value={storeFilter}
                onValueChange={(value) => {
                  setStoreFilter(value ?? "all");
                  setOrdersPage(1);
                  setOrdersLoading(true);
                }}
              >
                <SelectTrigger id="po-store-filter">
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
              <FieldLabel htmlFor="po-status-filter">Status</FieldLabel>
              <Select
                value={statusFilter}
                onValueChange={(value) => {
                  setStatusFilter(value ?? "all");
                  setOrdersPage(1);
                  setOrdersLoading(true);
                }}
              >
                <SelectTrigger id="po-status-filter">
                  <SelectValue>{() => selectedStatusLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="po-from-filter">Ordered from</FieldLabel>
              <Input
                id="po-from-filter"
                type="date"
                value={fromFilter}
                onChange={(e) => {
                  setFromFilter(e.target.value);
                  setOrdersPage(1);
                  setOrdersLoading(true);
                }}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="po-to-filter">Ordered to</FieldLabel>
              <Input
                id="po-to-filter"
                type="date"
                value={toFilter}
                onChange={(e) => {
                  setToFilter(e.target.value);
                  setOrdersPage(1);
                  setOrdersLoading(true);
                }}
              />
            </Field>
          </div>

          {hasFilters ? (
            <div className="mt-3 flex justify-end border-t border-line pt-3">
              <Button variant="quiet" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            </div>
          ) : null}
        </div>

        {ordersLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-3/4" />
          </div>
        ) : ordersError ? (
          <ErrorNotice
            title={ordersError.title}
            detail={ordersError.detail}
            action={
              <Button variant="secondary" size="sm" onClick={refreshAll}>
                Retry
              </Button>
            }
          />
        ) : orders.length === 0 ? (
          <EmptyState
            title={hasFilters ? "No orders match these filters" : "No orders yet"}
            guidance={
              hasFilters
                ? "Adjust or reset your filters to view purchase orders."
                : "Create an order from a ready delivery group above once suggestions are approved."
            }
            action={
              hasFilters ? (
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Reset filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            <div className="flex justify-end">
              <span className="num-tabular text-[length:var(--text-compact)] text-muted">
                Showing {rangeStart} to {rangeEnd} of {ordersTotal}
              </span>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Delivery on</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((po) => {
                  const ordered = po.units_ordered ?? po.total_quantity;
                  const received = po.units_received ?? po.received_quantity;
                  const progressPct =
                    ordered > 0
                      ? Math.max(0, Math.min(100, (received / ordered) * 100))
                      : 0;
                  const fullStoreName = storeLabel(po.store);
                  const shortStoreName = storeShortLabel(po.store);

                  return (
                    <TableRow
                      key={po.id}
                      tabIndex={0}
                      className="cursor-pointer focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-[-2px]"
                      onClick={() => router.push(`/purchase-orders/${po.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          router.push(`/purchase-orders/${po.id}`);
                        }
                      }}
                    >
                      <TableCell className="font-medium whitespace-nowrap text-ink">
                        {po.po_number}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {fullStoreName !== shortStoreName ? (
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
                      <TableCell className="whitespace-nowrap">
                        <StatusText status={mapOrderStatusForText(po.status)} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-ink">
                        {formatBusinessDate(
                          po.expected_delivery_date ?? po.expectedDeliveryDate
                        )}
                      </TableCell>
                      <TableCell>
                        <NumberCell
                          value={po.lines_count ?? po.item_count}
                          fixedDecimals={0}
                        />
                      </TableCell>
                      <TableCell>
                        <NumberCell value={ordered} fixedDecimals={0} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2.5">
                          <div
                            aria-hidden="true"
                            className="h-1.5 w-16 bg-line/40"
                          >
                            <div
                              className="h-full bg-kale"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <span className="num-tabular text-[length:var(--text-compact)] text-ink">
                            {formatNumber(received, { maxDecimals: 1 })} /{" "}
                            {formatNumber(ordered, { fixedDecimals: 0 })}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted">
                        {formatBusinessDate(po.order_date ?? po.orderDate)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between pt-2">
              <span className="num-tabular text-[length:var(--text-compact)] text-muted">
                Page {ordersPage} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={ordersPage <= 1}
                  onClick={() => {
                    setOrdersLoading(true);
                    setOrdersPage((p) => Math.max(1, p - 1));
                  }}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={ordersPage >= totalPages}
                  onClick={() => {
                    setOrdersLoading(true);
                    setOrdersPage((p) => Math.min(totalPages, p + 1));
                  }}
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Review items sheet */}
      <Sheet
        open={reviewGroup !== null}
        onOpenChange={(open) => {
          if (!open) setReviewGroup(null);
        }}
      >
        <SheetContent>
          {reviewGroup ? (
            <>
              <SheetHeader>
                <SheetTitle>{storeLabel(reviewGroup.store)}</SheetTitle>
                <SheetDescription>
                  Delivery on{" "}
                  {formatBusinessDate(reviewGroup.expected_delivery_date)} (
                  {formatDaysUntil(
                    relativeDaysFor(
                      reviewGroup.expected_delivery_date,
                      reviewGroup.lead_time_days
                    )
                  )}
                  )
                </SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-4">
                <p className="text-sm text-muted">
                  {reviewGroup.item_count}{" "}
                  {reviewGroup.item_count === 1 ? "item" : "items"},{" "}
                  <span className="num-tabular font-medium text-ink">
                    {formatNumber(reviewGroup.total_quantity, {
                      fixedDecimals: 0,
                    })}
                  </span>{" "}
                  units total.
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reviewGroup.recommendations.map((rec) => {
                      const wasChanged =
                        rec.final_qty !== null &&
                        rec.final_qty !== rec.recommended_qty;
                      return (
                        <TableRow key={rec.id}>
                          <TableCell className="text-ink">
                            {productLabel(rec.product)}
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberCell
                              value={rec.quantity}
                              fixedDecimals={0}
                            />
                            {wasChanged ? (
                              <div className="num-tabular text-right text-xs text-muted">
                                Changed from{" "}
                                {formatNumber(rec.recommended_qty, {
                                  fixedDecimals: 0,
                                })}
                              </div>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </SheetBody>
              {canManageOrders ? (
                <SheetFooter>
                  <Button
                    variant="secondary"
                    onClick={() => setReviewGroup(null)}
                  >
                    Close
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => setConfirmGroup(reviewGroup)}
                  >
                    Create order
                  </Button>
                </SheetFooter>
              ) : null}
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Single Create order dialog */}
      <Dialog
        open={confirmGroup !== null}
        onOpenChange={(open) => {
          if (!open && !creatingSingle) setConfirmGroup(null);
        }}
      >
        <DialogContent>
          {confirmGroup ? (
            <>
              <DialogHeader>
                <DialogTitle>Create purchase order</DialogTitle>
                <DialogDescription>
                  Create an order for {storeLabel(confirmGroup.store)} from the
                  approved suggestions in this delivery group.
                </DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-y border-line py-3 text-sm">
                <dt className="text-muted">Store</dt>
                <dd className="text-right font-medium text-ink">
                  {storeLabel(confirmGroup.store)}
                </dd>
                <dt className="text-muted">Delivery on</dt>
                <dd className="text-right font-medium text-ink">
                  {formatBusinessDate(confirmGroup.expected_delivery_date)}
                </dd>
                <dt className="text-muted">Items</dt>
                <dd className="num-tabular text-right font-medium text-ink">
                  {confirmGroup.item_count}
                </dd>
                <dt className="text-muted">Total units</dt>
                <dd className="num-tabular text-right font-medium text-ink">
                  {formatNumber(confirmGroup.total_quantity, {
                    fixedDecimals: 0,
                  })}
                </dd>
              </dl>
              <DialogFooter>
                <Button
                  variant="secondary"
                  disabled={creatingSingle}
                  onClick={() => setConfirmGroup(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  disabled={creatingSingle}
                  onClick={() => void handleCreateSingleOrder(confirmGroup)}
                >
                  {creatingSingle ? "Creating..." : "Create order"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Create all orders dialog */}
      <Dialog
        open={confirmAllOpen}
        onOpenChange={(open) => {
          if (!open) setConfirmAllOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Create all orders ({readyGroups.length})
            </DialogTitle>
            <DialogDescription>
              This will create one purchase order for each ready store and
              delivery date group ({totalReadyItems}{" "}
              {totalReadyItems === 1 ? "item" : "items"},{" "}
              {formatNumber(totalReadyUnits, { fixedDecimals: 0 })} units total).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setConfirmAllOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleCreateAllOrders()}
            >
              Create all orders ({readyGroups.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
