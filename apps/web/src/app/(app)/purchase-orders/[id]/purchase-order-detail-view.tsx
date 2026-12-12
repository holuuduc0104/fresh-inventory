"use client";

import * as React from "react";
import Link from "next/link";
import { useSession } from "@/components/layout/session-provider";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell } from "@/components/shared/number-cell";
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
import { formatApiError, proxyFetch } from "@/lib/api";
import { formatBusinessDate, productLabel, storeLabel } from "@/lib/format";
import type { PurchaseOrderDetail, PurchaseOrderStatus } from "@/types/api";

function mapOrderStatus(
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

export function PurchaseOrderDetailView({ orderId }: { orderId: string }) {
  const { canManageOrders } = useSession();
  const { add: addToast } = useToast();

  const [order, setOrder] = React.useState<PurchaseOrderDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [actionError, setActionError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [reloadTick, setReloadTick] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    proxyFetch<PurchaseOrderDetail>(`/purchase-orders/${orderId}`)
      .then((data) => {
        if (!active) return;
        setOrder(data);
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
  }, [orderId, reloadTick]);

  async function handleCancelOrder() {
    if (!order) return;
    setCancelling(true);
    setActionError(null);
    try {
      const updated = await proxyFetch<PurchaseOrderDetail>(
        `/purchase-orders/${order.id}/cancel`,
        { method: "PATCH" }
      );
      setOrder((prev) =>
        prev ? { ...prev, status: updated.status } : updated
      );
      setCancelOpen(false);
      addToast({
        title: "Order cancelled",
        description: `${order.po_number} has been cancelled.`,
      });
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (err) {
      setCancelOpen(false);
      setActionError(formatApiError(err, "Could not cancel purchase order"));
      setLoading(true);
      setReloadTick((t) => t + 1);
    } finally {
      setCancelling(false);
    }
  }

  const totalReceived = order
    ? order.items.reduce((sum, item) => sum + item.received_quantity, 0)
    : 0;
  const canReceive =
    canManageOrders &&
    order !== null &&
    (order.status === "ordered" || order.status === "partially_received");
  const canCancel =
    canManageOrders &&
    order !== null &&
    order.status === "ordered" &&
    totalReceived === 0;

  return (
    <div className="max-w-[1040px] space-y-8 pb-12">
      <div>
        <Link
          href="/purchase-orders"
          className="text-[length:var(--text-compact)] font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
        >
          Back to purchase orders
        </Link>
      </div>

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-32 w-full" />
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
            title={order.po_number}
            description={`${storeLabel(order.store)}, delivery on ${formatBusinessDate(
              order.expected_delivery_date ?? order.expectedDeliveryDate
            )}.`}
            actions={
              canReceive || canCancel ? (
                <>
                  {canCancel ? (
                    <Button
                      variant="reject"
                      onClick={() => setCancelOpen(true)}
                    >
                      Cancel order
                    </Button>
                  ) : null}
                  {canReceive ? (
                    <Link href={`/purchase-orders/${order.id}/receive`}>
                      <Button variant="primary">Receive goods</Button>
                    </Link>
                  ) : null}
                </>
              ) : undefined
            }
          />

          {actionError ? (
            <ErrorNotice
              title={actionError.title}
              detail={actionError.detail}
            />
          ) : null}

          <section className="divide-y divide-line border-y border-line bg-paper text-sm">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-muted">Status</span>
              <StatusText status={mapOrderStatus(order.status)} />
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-muted">Store</span>
              <span className="font-medium text-ink">
                {storeLabel(order.store)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-muted">Delivery on</span>
              <span className="text-ink">
                {formatBusinessDate(
                  order.expected_delivery_date ?? order.expectedDeliveryDate
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-muted">Created by</span>
              <span className="text-ink">
                {order.created_by ?? order.createdByUser?.name ?? "–"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-muted">Created on</span>
              <span className="text-ink">
                {formatBusinessDate(order.created_at ?? order.createdAt)}
              </span>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">Order items</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Remaining</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium text-ink">
                      {productLabel(item.product)}
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={item.ordered_quantity ?? item.quantity}
                        maxDecimals={3}
                      />
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={item.received_quantity}
                        maxDecimals={3}
                      />
                    </TableCell>
                    <TableCell className="font-semibold">
                      <NumberCell
                        value={item.remaining_quantity}
                        maxDecimals={3}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          {order.receipts && order.receipts.length > 0 ? (
            <section className="space-y-4 border-t border-line pt-8">
              <h2 className="text-lg font-semibold text-ink">Receipt history</h2>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead>Expiry date</TableHead>
                    <TableHead>Batch</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.receipts.map((receipt) => (
                    <TableRow key={receipt.id}>
                      <TableCell className="whitespace-nowrap text-ink">
                        {formatBusinessDate(receipt.received_at)}
                      </TableCell>
                      <TableCell className="text-ink">
                        {productLabel(receipt.product)}
                      </TableCell>
                      <TableCell>
                        <NumberCell
                          value={receipt.quantity_received}
                          maxDecimals={3}
                        />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-ink">
                        {formatBusinessDate(receipt.expiry_date)}
                      </TableCell>
                      <TableCell className="text-[length:var(--text-compact)] text-muted">
                        {receipt.batch_code}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
          ) : null}

          <Dialog
            open={cancelOpen}
            onOpenChange={(open) => {
              if (!open && !cancelling) setCancelOpen(false);
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Cancel {order.po_number}</DialogTitle>
                <DialogDescription>
                  Cancel {order.po_number}? Approved suggestions on this order
                  will return to Ready to order if they still belong to the
                  latest forecast.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="secondary"
                  disabled={cancelling}
                  onClick={() => setCancelOpen(false)}
                >
                  Keep order
                </Button>
                <Button
                  variant="reject"
                  disabled={cancelling}
                  onClick={() => void handleCancelOrder()}
                >
                  {cancelling ? "Cancelling..." : "Cancel order"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      ) : null}
    </div>
  );
}
