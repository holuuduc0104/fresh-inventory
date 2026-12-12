"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "@/components/layout/session-provider";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell } from "@/components/shared/number-cell";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/input";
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
import { ApiError, formatApiError, proxyFetch } from "@/lib/api";
import {
  addDaysIso,
  formatBusinessDate,
  productLabel,
  storeLabel,
} from "@/lib/format";
import type {
  CreateGoodsReceiptsResponse,
  PurchaseOrderDetail,
  PurchaseOrderItemDetail,
} from "@/types/api";

interface LineDraft {
  qty: string;
  expiryDate: string;
}

interface LineErrors {
  qty?: string;
  expiryDate?: string;
}

function hasMoreThanThreeDecimals(raw: string): boolean {
  const trimmed = raw.trim();
  const parts = trimmed.split(".");
  return parts.length === 2 && parts[1].length > 3;
}

export function ReceiveGoodsView({ orderId }: { orderId: string }) {
  const router = useRouter();
  const { businessDate, loading: sessionLoading, canManageOrders } =
    useSession();
  const { add: addToast } = useToast();

  const [order, setOrder] = React.useState<PurchaseOrderDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [drafts, setDrafts] = React.useState<Record<number, LineDraft>>({});
  const [lineErrors, setLineErrors] = React.useState<Record<number, LineErrors>>(
    {}
  );
  const [formError, setFormError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [reloadTick, setReloadTick] = React.useState(0);

  const effectiveBusinessDate = businessDate ?? "2017-07-18";
  const minExpiryDate = addDaysIso(effectiveBusinessDate, 1);

  const initDrafts = React.useCallback(
    (items: PurchaseOrderItemDetail[]) => {
      const next: Record<number, LineDraft> = {};
      for (const item of items) {
        const shelfLife = item.shelf_life_days ?? 1;
        const defaultExpiry =
          item.default_expiry_date ??
          addDaysIso(effectiveBusinessDate, shelfLife);
        next[item.id] = {
          qty: item.remaining_quantity > 0 ? String(item.remaining_quantity) : "0",
          expiryDate: defaultExpiry,
        };
      }
      setDrafts(next);
      setLineErrors({});
    },
    [effectiveBusinessDate]
  );

  React.useEffect(() => {
    if (sessionLoading || !canManageOrders) return;
    let active = true;
    proxyFetch<PurchaseOrderDetail>(`/purchase-orders/${orderId}`)
      .then((data) => {
        if (!active) return;
        setOrder(data);
        initDrafts(data.items);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load purchase order"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [orderId, sessionLoading, canManageOrders, reloadTick, initDrafts]);

  if (sessionLoading) {
    return (
      <div className="max-w-[1080px] space-y-6 pb-12">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!canManageOrders) {
    return (
      <div className="max-w-[820px] space-y-6 pb-12">
        <PageHeader title="Receive goods" />
        <ErrorNotice
          title="You do not have access to this page."
          detail="Only Purchasing Staff and Administrators can record goods receipts."
          action={
            <Link href={`/purchase-orders/${orderId}`}>
              <Button variant="secondary" size="sm">
                Back to order
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  function handleFillAllRemaining() {
    if (!order) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const item of order.items) {
        if (item.remaining_quantity > 0) {
          next[item.id] = {
            qty: String(item.remaining_quantity),
            expiryDate:
              prev[item.id]?.expiryDate ??
              item.default_expiry_date ??
              minExpiryDate,
          };
        }
      }
      return next;
    });
    setLineErrors({});
    setFormError(null);
  }

  function updateDraft(itemId: number, patch: Partial<LineDraft>) {
    setDrafts((prev) => ({
      ...prev,
      [itemId]: {
        qty: prev[itemId]?.qty ?? "0",
        expiryDate: prev[itemId]?.expiryDate ?? minExpiryDate,
        ...patch,
      },
    }));
    setLineErrors((prev) => {
      if (!prev[itemId]) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
    setFormError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!order) return;

    const nextErrors: Record<number, LineErrors> = {};
    const payloadItems: Array<{
      store_id: number;
      product_id: number;
      quantity: number;
      expiry_date: string;
      purchase_order_item_id: number;
    }> = [];

    for (const item of order.items) {
      if (item.remaining_quantity <= 0) continue;
      const draft = drafts[item.id];
      const rawQty = (draft?.qty ?? "").trim();
      const parsedQty = Number(rawQty);

      if (rawQty === "" || !Number.isFinite(parsedQty) || parsedQty < 0) {
        nextErrors[item.id] = {
          qty: "Enter a quantity of 0 or greater.",
        };
        continue;
      }
      if (hasMoreThanThreeDecimals(rawQty)) {
        nextErrors[item.id] = {
          qty: "Use at most 3 decimal places.",
        };
        continue;
      }
      if (parsedQty > item.remaining_quantity + 1e-9) {
        nextErrors[item.id] = {
          qty: `Cannot exceed remaining quantity (${item.remaining_quantity}).`,
        };
        continue;
      }
      if (parsedQty === 0) continue;

      const exp = (draft?.expiryDate ?? "").trim();
      if (!exp || exp <= effectiveBusinessDate) {
        nextErrors[item.id] = {
          expiryDate: `Choose a date after ${formatBusinessDate(effectiveBusinessDate)}.`,
        };
        continue;
      }

      payloadItems.push({
        store_id: order.storeId,
        product_id: item.productId,
        quantity: Number(parsedQty.toFixed(3)),
        expiry_date: exp,
        purchase_order_item_id: item.id,
      });
    }

    if (Object.keys(nextErrors).length > 0) {
      setLineErrors(nextErrors);
      setFormError({
        title: "Check the highlighted lines",
        detail: "Fix the quantity or expiry date errors before submitting.",
      });
      return;
    }

    if (payloadItems.length === 0) {
      setFormError({
        title: "Nothing to receive",
        detail: "Enter a quantity greater than 0 for at least one line.",
      });
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setLineErrors({});
    try {
      await proxyFetch<CreateGoodsReceiptsResponse>("/goods-receipts", {
        method: "POST",
        body: JSON.stringify({ items: payloadItems }),
      });
      addToast({
        title: "Goods received",
        description: `Recorded ${payloadItems.length} ${
          payloadItems.length === 1 ? "batch" : "batches"
        } for ${order.po_number}.`,
      });
      router.push(`/purchase-orders/${order.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setFormError({
          title: "Cannot receive goods",
          detail:
            "This order can no longer receive goods because it was cancelled or already fully received.",
        });
        setLoading(true);
        setReloadTick((t) => t + 1);
      } else if (err instanceof ApiError && err.status === 400) {
        const match = err.message.match(/purchase order item (\d+)/i);
        if (match) {
          const itemId = Number(match[1]);
          setLineErrors((prev) => ({
            ...prev,
            [itemId]: { qty: err.message },
          }));
        }
        setFormError({
          title: "Could not receive goods",
          detail: err.message,
        });
      } else {
        setFormError(formatApiError(err, "Could not receive goods"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const canReceiveOrder =
    order !== null &&
    (order.status === "ordered" || order.status === "partially_received");

  return (
    <div className="max-w-[1120px] space-y-8 pb-12">
      <div>
        <Link
          href={`/purchase-orders/${orderId}`}
          className="text-[length:var(--text-compact)] font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
        >
          Back to order
        </Link>
      </div>

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : loadError ? (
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
      ) : order ? (
        <>
          <PageHeader
            title={`Receive goods for ${order.po_number}`}
            description={`${storeLabel(order.store)}, expected ${formatBusinessDate(
              order.expected_delivery_date ?? order.expectedDeliveryDate
            )}.`}
            actions={
              canReceiveOrder ? (
                <Button
                  variant="secondary"
                  type="button"
                  disabled={submitting}
                  onClick={handleFillAllRemaining}
                >
                  Fill all remaining
                </Button>
              ) : undefined
            }
          />

          {formError ? (
            <ErrorNotice title={formError.title} detail={formError.detail} />
          ) : null}

          {!canReceiveOrder ? (
            <ErrorNotice
              title="Order is not open for receiving"
              detail={
                order.status === "cancelled"
                  ? "This purchase order has been cancelled and cannot receive goods."
                  : "All items on this purchase order have already been received."
              }
              action={
                <Link href={`/purchase-orders/${order.id}`}>
                  <Button variant="secondary" size="sm">
                    Back to order
                  </Button>
                </Link>
              }
            />
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Remaining</TableHead>
                    <TableHead className="w-44">Receiving now</TableHead>
                    <TableHead className="w-72">Expiry date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => {
                    const done = item.remaining_quantity <= 0;
                    const draft = drafts[item.id] ?? {
                      qty: "0",
                      expiryDate: item.default_expiry_date ?? minExpiryDate,
                    };
                    const errs = lineErrors[item.id];
                    const shelfLife = item.shelf_life_days ?? 1;

                    return (
                      <TableRow key={item.id}>
                        <TableCell className="align-top pt-3">
                          <div className="font-medium text-ink">
                            {productLabel(item.product)}
                          </div>
                          {done ? (
                            <span className="text-xs text-muted">
                              Already received
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top pt-3">
                          <NumberCell
                            value={item.remaining_quantity}
                            maxDecimals={3}
                          />
                        </TableCell>
                        <TableCell className="align-top pt-2.5">
                          <Input
                            aria-label={`Receiving now for ${productLabel(item.product)}`}
                            type="number"
                            min={0}
                            max={item.remaining_quantity}
                            step="any"
                            value={draft.qty}
                            disabled={done || submitting}
                            aria-invalid={Boolean(errs?.qty)}
                            onChange={(e) =>
                              updateDraft(item.id, { qty: e.target.value })
                            }
                            className="num-tabular text-right"
                          />
                          {errs?.qty ? (
                            <FieldError className="mt-1">{errs.qty}</FieldError>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top pt-2.5">
                          <Input
                            aria-label={`Expiry date for ${productLabel(item.product)}`}
                            type="date"
                            min={minExpiryDate}
                            value={draft.expiryDate}
                            disabled={done || submitting}
                            aria-invalid={Boolean(errs?.expiryDate)}
                            onChange={(e) =>
                              updateDraft(item.id, {
                                expiryDate: e.target.value,
                              })
                            }
                          />
                          {!done ? (
                            <p className="mt-1 text-xs text-muted">
                              Calculated from a shelf life of {shelfLife}{" "}
                              {shelfLife === 1 ? "day" : "days"}. Change it if
                              the label says otherwise.
                            </p>
                          ) : null}
                          {errs?.expiryDate ? (
                            <FieldError className="mt-1">
                              {errs.expiryDate}
                            </FieldError>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
                <Link href={`/purchase-orders/${order.id}`}>
                  <Button variant="secondary" type="button" disabled={submitting}>
                    Back to order
                  </Button>
                </Link>
                <Button variant="primary" type="submit" disabled={submitting}>
                  {submitting ? "Receiving..." : "Receive goods"}
                </Button>
              </div>
            </form>
          )}
        </>
      ) : null}
    </div>
  );
}
