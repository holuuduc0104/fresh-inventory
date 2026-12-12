"use client";

import * as React from "react";
import Link from "next/link";
import { useSession } from "@/components/layout/session-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { FlagMark } from "@/components/shared/flag-mark";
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
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatApiError, proxyFetch } from "@/lib/api";
import {
  addDaysIso,
  familyLabel,
  formatBusinessDate,
  productLabel,
  storeLabel,
  storeShortLabel,
} from "@/lib/format";
import type {
  InventoryBatchItem,
  InventoryStockItem,
  PaginatedResponse,
  Store,
} from "@/types/api";

const PAGE_LIMIT = 20;
const FAMILY_CODES = ["BREAD/BAKERY", "DAIRY", "DELI", "EGGS", "POULTRY"];

export function InventoryView() {
  const { businessDate } = useSession();

  const [stores, setStores] = React.useState<Store[]>([]);
  const [storeFilter, setStoreFilter] = React.useState("all");
  const [familyFilter, setFamilyFilter] = React.useState("all");
  const [searchInput, setSearchInput] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [page, setPage] = React.useState(1);

  const [items, setItems] = React.useState<InventoryStockItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [reloadTick, setReloadTick] = React.useState(0);

  const [activePair, setActivePair] = React.useState<InventoryStockItem | null>(
    null
  );
  const [batches, setBatches] = React.useState<InventoryBatchItem[]>([]);
  const [batchesLoading, setBatchesLoading] = React.useState(false);
  const [batchesError, setBatchesError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  React.useEffect(() => {
    const handle = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  React.useEffect(() => {
    let active = true;
    proxyFetch<Store[]>("/stores")
      .then((data) => {
        if (active) setStores(data);
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(PAGE_LIMIT));
    if (storeFilter !== "all") params.set("store_id", storeFilter);
    if (familyFilter !== "all") params.set("family", familyFilter);
    if (searchQuery) params.set("q", searchQuery);

    proxyFetch<PaginatedResponse<InventoryStockItem>>(
      `/inventory/stock?${params.toString()}`
    )
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setTotal(res.total);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load inventory stock"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, storeFilter, familyFilter, searchQuery, reloadTick]);

  React.useEffect(() => {
    if (!activePair) return;
    let active = true;
    proxyFetch<PaginatedResponse<InventoryBatchItem>>(
      `/inventory/batches?store_id=${activePair.store_id}&product_id=${activePair.product_id}&limit=100`
    )
      .then((res) => {
        if (!active) return;
        setBatches(res.items);
        setBatchesError(null);
      })
      .catch((err) => {
        if (!active) return;
        setBatchesError(formatApiError(err, "Could not load item batches"));
      })
      .finally(() => {
        if (active) setBatchesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activePair]);

  function openPairSheet(row: InventoryStockItem) {
    setBatches([]);
    setBatchesError(null);
    setBatchesLoading(true);
    setActivePair(row);
  }

  function resetFilters() {
    setStoreFilter("all");
    setFamilyFilter("all");
    setSearchInput("");
    setSearchQuery("");
    setPage(1);
    setLoading(true);
  }

  const hasFilters =
    storeFilter !== "all" || familyFilter !== "all" || searchQuery !== "";
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const rangeEnd = Math.min(total, page * PAGE_LIMIT);

  const effectiveToday = (businessDate ?? "2017-07-18").slice(0, 10);
  const soonLimit = addDaysIso(effectiveToday, 2);

  const selectedStoreLabel =
    storeFilter === "all"
      ? "All stores"
      : (() => {
          const match = stores.find((s) => String(s.id) === storeFilter);
          return match ? storeLabel(match) : `Store ${storeFilter}`;
        })();
  const selectedFamilyLabel =
    familyFilter === "all" ? "All families" : familyLabel(familyFilter);

  return (
    <div className="max-w-[1120px] space-y-6 pb-12">
      <PageHeader
        title="Inventory"
        description="Review current sellable stock, items expiring soon, and batch expiry dates."
      />

      <div className="border border-line bg-paper p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="inv-store-filter">Store</FieldLabel>
            <Select
              value={storeFilter}
              onValueChange={(value) => {
                setStoreFilter(value ?? "all");
                setPage(1);
                setLoading(true);
              }}
            >
              <SelectTrigger id="inv-store-filter">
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
            <FieldLabel htmlFor="inv-family-filter">Product family</FieldLabel>
            <Select
              value={familyFilter}
              onValueChange={(value) => {
                setFamilyFilter(value ?? "all");
                setPage(1);
                setLoading(true);
              }}
            >
              <SelectTrigger id="inv-family-filter">
                <SelectValue>{() => selectedFamilyLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All families</SelectItem>
                {FAMILY_CODES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {familyLabel(code)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="inv-search">Search item</FieldLabel>
            <Input
              id="inv-search"
              placeholder="Search SKU or name"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setLoading(true);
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

      {loadError ? (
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
      ) : loading ? (
        <div className="space-y-3">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-3/4" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? "No stock matches these filters" : "No stock on hand"
          }
          guidance={
            hasFilters
              ? "Adjust or reset your filters to view available stock."
              : "Receive a purchase order to add stock batches."
          }
          action={
            hasFilters ? (
              <Button variant="secondary" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            ) : (
              <Link href="/purchase-orders">
                <Button variant="secondary" size="sm">
                  Open purchase orders
                </Button>
              </Link>
            )
          }
        />
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <span className="num-tabular text-[length:var(--text-compact)] text-muted">
              Showing {rangeStart} to {rangeEnd} of {total}
            </span>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">In stock</TableHead>
                <TableHead className="text-right">
                  Expiring within 2 days
                </TableHead>
                <TableHead className="text-right">Expired on shelf</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row) => {
                const isSelected =
                  activePair?.store_id === row.store_id &&
                  activePair?.product_id === row.product_id;
                const fullStoreName = storeLabel(row.store);
                const shortStoreName = storeShortLabel(row.store);

                return (
                  <TableRow
                    key={`${row.store_id}-${row.product_id}`}
                    selected={isSelected}
                    tabIndex={0}
                    className="cursor-pointer focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-[-2px]"
                    onClick={() => openPairSheet(row)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openPairSheet(row);
                      }
                    }}
                  >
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
                    <TableCell className="font-medium text-ink">
                      {productLabel(row.product)}
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={row.usable_quantity}
                        fixedDecimals={1}
                      />
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={row.expiring_soon_quantity}
                        fixedDecimals={1}
                      />
                    </TableCell>
                    <TableCell>
                      {row.expired_on_shelf_quantity > 0 ? (
                        <div className="flex justify-end">
                          <FlagMark
                            flag="expiry"
                            label={formatNumber(row.expired_on_shelf_quantity, {
                              fixedDecimals: 1,
                            })}
                          />
                        </div>
                      ) : (
                        <NumberCell value={0} fixedDecimals={1} />
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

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

      {/* Batch detail sheet */}
      <Sheet
        open={activePair !== null}
        onOpenChange={(open) => {
          if (!open) setActivePair(null);
        }}
      >
        <SheetContent>
          {activePair ? (
            <>
              <SheetHeader>
                <SheetTitle>{productLabel(activePair.product)}</SheetTitle>
                <SheetDescription>
                  {storeLabel(activePair.store)}
                </SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-5">
                <div className="divide-y divide-line border-y border-line bg-paper text-sm">
                  <div className="flex items-center justify-between gap-4 px-3 py-2">
                    <span className="shrink-0 whitespace-nowrap text-muted">
                      In stock (sellable)
                    </span>
                    <div className="w-24">
                      <NumberCell
                        value={activePair.usable_quantity}
                        fixedDecimals={1}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4 px-3 py-2">
                    <span className="shrink-0 whitespace-nowrap text-muted">
                      Expiring within 2 days
                    </span>
                    <div className="w-24">
                      <NumberCell
                        value={activePair.expiring_soon_quantity}
                        fixedDecimals={1}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4 px-3 py-2">
                    <span className="shrink-0 whitespace-nowrap text-muted">
                      Expired on shelf
                    </span>
                    <div className="w-24">
                      <NumberCell
                        value={activePair.expired_on_shelf_quantity}
                        fixedDecimals={1}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-ink">Batches</h3>
                  {batchesLoading ? (
                    <div className="space-y-2">
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                    </div>
                  ) : batchesError ? (
                    <ErrorNotice
                      title={batchesError.title}
                      detail={batchesError.detail}
                    />
                  ) : batches.length === 0 ? (
                    <p className="text-sm text-muted">
                      No active batches for this item.
                    </p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Received</TableHead>
                          <TableHead>Expires</TableHead>
                          <TableHead className="text-right">Remaining</TableHead>
                          <TableHead>Source</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {batches.map((b) => {
                          const expiryDay = b.expiryDate.slice(0, 10);
                          const isExpired = expiryDay <= effectiveToday;
                          const isExpiringSoon =
                            !isExpired && expiryDay <= soonLimit;
                          return (
                            <TableRow key={b.id}>
                              <TableCell className="whitespace-nowrap text-ink">
                                {formatBusinessDate(b.receivedAt)}
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                <div className="text-ink">
                                  {formatBusinessDate(b.expiryDate)}
                                </div>
                                {isExpired ? (
                                  <FlagMark
                                    flag="expiry"
                                    label="Expired"
                                    className="text-xs"
                                  />
                                ) : isExpiringSoon ? (
                                  <FlagMark
                                    flag="expiry"
                                    label="Expiring soon"
                                    className="text-xs"
                                  />
                                ) : null}
                              </TableCell>
                              <TableCell>
                                <NumberCell
                                  value={Number(b.quantityOnHand)}
                                  fixedDecimals={1}
                                />
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                {b.purchase_order_id ? (
                                  <Link
                                    href={`/purchase-orders/${b.purchase_order_id}`}
                                    className="font-medium text-kale underline underline-offset-2"
                                  >
                                    {b.source}
                                  </Link>
                                ) : (
                                  <span className="text-[length:var(--text-compact)] text-muted">
                                    {b.source}
                                  </span>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </SheetBody>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
