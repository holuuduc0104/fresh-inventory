"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { FlagMark } from "@/components/shared/flag-mark";
import { StatusText } from "@/components/shared/status-text";
import { ErrorNotice } from "@/components/shared/error-notice";
import { StockGauge } from "@/components/shared/stock-gauge";
import { formatNumber } from "@/components/shared/number-cell";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldHint,
  FieldLabel,
  Input,
} from "@/components/ui/input";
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
import { useToast } from "@/components/ui/toast";
import { ApiError, formatApiError, proxyFetch } from "@/lib/api";
import { formatPoNumber, productLabel, storeLabel } from "@/lib/format";
import type {
  EffectiveProductParameters,
  RecommendationItem,
} from "@/types/api";

interface RecommendationSheetProps {
  recommendation: RecommendationItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canAct: boolean;
  onUpdated: (updated: Partial<RecommendationItem> & { id: number }) => void;
  onConflictRefresh: () => void;
}

type ActionMode = "view" | "edit" | "reject";

export function RecommendationSheet({
  recommendation,
  open,
  onOpenChange,
  canAct,
  onUpdated,
  onConflictRefresh,
}: RecommendationSheetProps) {
  const { add: addToast } = useToast();

  const [mode, setMode] = React.useState<ActionMode>("view");
  const [showCalc, setShowCalc] = React.useState(false);
  const [effectiveParams, setEffectiveParams] =
    React.useState<EffectiveProductParameters | null>(null);
  const [loadedParamsKey, setLoadedParamsKey] = React.useState<string | null>(
    null
  );

  const [editQty, setEditQty] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const currentParamsKey = recommendation
    ? `${recommendation.storeId}|${recommendation.productId}`
    : null;
  const paramsLoading =
    open && currentParamsKey !== null && loadedParamsKey !== currentParamsKey;

  React.useEffect(() => {
    if (!open || !recommendation || !currentParamsKey) return;
    let active = true;
    proxyFetch<EffectiveProductParameters>(
      `/product-parameters/effective?product_id=${recommendation.productId}&store_id=${recommendation.storeId}`
    )
      .then((data) => {
        if (!active) return;
        setEffectiveParams(data);
        setLoadedParamsKey(currentParamsKey);
      })
      .catch(() => {
        if (!active) return;
        setEffectiveParams(null);
        setLoadedParamsKey(currentParamsKey);
      });
    return () => {
      active = false;
    };
  }, [open, recommendation, currentParamsKey]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setMode("view");
      setShowCalc(false);
      setFormError(null);
      setActionError(null);
      setReason("");
    }
    onOpenChange(nextOpen);
  }

  function enterEditMode() {
    if (!recommendation) return;
    const current = Number(
      recommendation.finalQty ?? recommendation.recommendedQty
    );
    setEditQty(String(Math.round(current)));
    setReason("");
    setFormError(null);
    setActionError(null);
    setMode("edit");
  }

  function enterRejectMode() {
    setReason("");
    setFormError(null);
    setActionError(null);
    setMode("reject");
  }

  function handleActionFailure(err: unknown, fallbackTitle: string) {
    if (err instanceof ApiError && err.status === 409) {
      const lower = err.message.toLowerCase();
      setActionError({
        title: "Suggestion cannot be updated",
        detail: lower.includes("run superseded")
          ? "This suggestion belongs to an older forecast. Run a new forecast to continue."
          : "This suggestion was already updated. The list has been refreshed.",
      });
      setMode("view");
      onConflictRefresh();
      return;
    }
    setActionError(formatApiError(err, fallbackTitle));
  }

  async function handleApprove() {
    if (!recommendation) return;
    setSubmitting(true);
    setActionError(null);
    try {
      const updated = await proxyFetch<RecommendationItem>(
        `/recommendations/${recommendation.id}/approve`,
        { method: "PATCH" }
      );
      onUpdated({
        id: recommendation.id,
        status: updated.status,
        finalQty: updated.finalQty,
        decidedBy: updated.decidedBy,
        decidedAt: updated.decidedAt,
      });
      addToast({
        title: "Approved",
        description: `${productLabel(recommendation.product)} approved for ordering.`,
      });
      handleOpenChange(false);
    } catch (err) {
      handleActionFailure(err, "Could not approve suggestion");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!recommendation) return;

    const trimmedReason = reason.trim();
    const parsedQty = Number(editQty);
    if (
      editQty.trim() === "" ||
      !Number.isInteger(parsedQty) ||
      parsedQty < 0
    ) {
      setFormError("Enter a whole number of 0 or greater.");
      return;
    }
    if (!trimmedReason) {
      setFormError("Enter a reason for changing the quantity.");
      return;
    }

    setFormError(null);
    setActionError(null);
    setSubmitting(true);
    try {
      const updated = await proxyFetch<RecommendationItem>(
        `/recommendations/${recommendation.id}/edit`,
        {
          method: "PATCH",
          body: JSON.stringify({
            quantity: parsedQty,
            reason: trimmedReason,
          }),
        }
      );
      onUpdated({
        id: recommendation.id,
        status: updated.status,
        finalQty: updated.finalQty,
        decisionReason: updated.decisionReason,
        editedBy: updated.editedBy,
        editedAt: updated.editedAt,
      });
      addToast({
        title: "Quantity changed",
        description: `Updated ${productLabel(recommendation.product)} to ${parsedQty}.`,
      });
      setMode("view");
    } catch (err) {
      handleActionFailure(err, "Could not save quantity change");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReject(e: React.FormEvent) {
    e.preventDefault();
    if (!recommendation) return;

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setFormError("Enter a reason for rejecting this suggestion.");
      return;
    }

    setFormError(null);
    setActionError(null);
    setSubmitting(true);
    try {
      const updated = await proxyFetch<RecommendationItem>(
        `/recommendations/${recommendation.id}/reject`,
        {
          method: "PATCH",
          body: JSON.stringify({ reason: trimmedReason }),
        }
      );
      onUpdated({
        id: recommendation.id,
        status: updated.status,
        decisionReason: updated.decisionReason,
        decidedBy: updated.decidedBy,
        decidedAt: updated.decidedAt,
      });
      addToast({
        title: "Rejected",
        description: `${productLabel(recommendation.product)} marked as rejected.`,
      });
      handleOpenChange(false);
    } catch (err) {
      handleActionFailure(err, "Could not reject suggestion");
    } finally {
      setSubmitting(false);
    }
  }

  if (!recommendation) {
    return null;
  }

  const recommendedQty = Number(recommendation.recommendedQty);
  const currentQty = Number(recommendation.finalQty ?? recommendation.recommendedQty);
  const wasChanged =
    recommendation.finalQty !== null &&
    Number(recommendation.finalQty) !== recommendedQty;
  const orderMultiple = effectiveParams?.orderMultiple ?? 1;

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{productLabel(recommendation.product)}</SheetTitle>
          <SheetDescription>{storeLabel(recommendation.store)}</SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="flex items-center gap-4">
              <FlagMark flag={recommendation.riskFlag} />
              <div className="flex items-center gap-2">
                <StatusText
                  status={
                    recommendation.status === "rejected"
                      ? "rejected"
                      : recommendation.status === "approved"
                        ? recommendation.purchase_order_id !== null
                          ? "ordered"
                          : "approved"
                        : "pending"
                  }
                />
                {recommendation.purchase_order_id !== null ? (
                  <Link
                    href={`/purchase-orders/${recommendation.purchase_order_id}`}
                    className="text-[length:var(--text-compact)] font-medium text-kale underline underline-offset-2"
                  >
                    {formatPoNumber(recommendation.purchase_order_id)}
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {recommendation.purchase_order_id !== null ? (
                <Link
                  href={`/purchase-orders/${recommendation.purchase_order_id}`}
                >
                  <Button variant="secondary" size="sm">
                    View order
                  </Button>
                </Link>
              ) : null}
              <Link
                href={`/forecasts?store_id=${recommendation.storeId}&product_id=${recommendation.productId}`}
              >
                <Button variant="secondary" size="sm">
                  View forecast
                </Button>
              </Link>
            </div>
          </div>

          <StockGauge
            variant="large"
            inStock={Number(recommendation.usableStock)}
            suggestedOrder={currentQty}
            demandP10={recommendation.coverDemandP10}
            demandP50={recommendation.coverDemandP50}
            demandP90={recommendation.coverDemandP90}
            orderUpTo={Number(recommendation.orderUpToLevel)}
          />

          <div className="space-y-2 border-t border-line pt-4">
            <p className="max-w-[70ch] text-sm text-ink">
              {recommendation.explanation}
            </p>
            {wasChanged ? (
              <p className="text-[length:var(--text-compact)] text-muted">
                Changed from {formatNumber(recommendedQty)} to{" "}
                <span className="font-medium text-ink">
                  {formatNumber(currentQty)}
                </span>
                {recommendation.decisionReason
                  ? ` (${recommendation.decisionReason})`
                  : ""}
              </p>
            ) : null}
            {recommendation.status === "rejected" &&
            recommendation.decisionReason ? (
              <p className="text-[length:var(--text-compact)] text-stockout">
                Rejection reason: {recommendation.decisionReason}
              </p>
            ) : null}
          </div>

          {paramsLoading ? (
            <div className="space-y-2 border-t border-line pt-4">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-56" />
            </div>
          ) : effectiveParams ? (
            <div className="space-y-1.5 border-t border-line pt-4 text-sm text-ink">
              <div className="flex items-baseline justify-between gap-3">
                <span>
                  Delivery takes{" "}
                  <span className="num-tabular font-semibold">
                    {effectiveParams.leadTimeDays}
                  </span>{" "}
                  {effectiveParams.leadTimeDays === 1 ? "day" : "days"}
                </span>
                <span className="text-[length:var(--text-compact)] text-muted">
                  {effectiveParams.source === "store"
                    ? "Store setting"
                    : "Default setting"}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span>
                  Shelf life{" "}
                  <span className="num-tabular font-semibold">
                    {effectiveParams.shelfLifeDays}
                  </span>{" "}
                  {effectiveParams.shelfLifeDays === 1 ? "day" : "days"}
                </span>
                <span className="text-[length:var(--text-compact)] text-muted">
                  {effectiveParams.source === "store"
                    ? "Store setting"
                    : "Default setting"}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span>
                  Ordered in multiples of{" "}
                  <span className="num-tabular font-semibold">
                    {effectiveParams.orderMultiple}
                  </span>
                </span>
                <span className="text-[length:var(--text-compact)] text-muted">
                  {effectiveParams.source === "store"
                    ? "Store setting"
                    : "Default setting"}
                </span>
              </div>
            </div>
          ) : null}

          <div className="border-t border-line pt-4">
            <button
              type="button"
              aria-expanded={showCalc}
              onClick={() => setShowCalc((prev) => !prev)}
              className="flex min-h-8 w-full items-center justify-between text-left text-[length:var(--text-compact)] font-medium text-muted transition-colors hover:text-ink outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2"
            >
              <span>How this was calculated</span>
              <ChevronDown
                className={`size-4 transition-transform ${
                  showCalc ? "rotate-180" : ""
                }`}
                strokeWidth={1.5}
              />
            </button>

            {showCalc ? (
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border border-line bg-page p-3 text-[length:var(--text-compact)]">
                <dt className="text-muted">Cover period</dt>
                <dd className="num-tabular text-right text-ink">
                  {recommendation.coverDays}{" "}
                  {recommendation.coverDays === 1 ? "day" : "days"}
                </dd>
                <dt className="text-muted">Quantiles (P10 / P50 / P90)</dt>
                <dd className="num-tabular text-right text-ink">
                  {formatNumber(recommendation.coverDemandP10)} /{" "}
                  {formatNumber(recommendation.coverDemandP50)} /{" "}
                  {formatNumber(recommendation.coverDemandP90)}
                </dd>
                <dt className="text-muted">Order-up-to level</dt>
                <dd className="num-tabular text-right text-ink">
                  {formatNumber(Number(recommendation.orderUpToLevel))}
                </dd>
                <dt className="text-muted">Target service level</dt>
                <dd className="num-tabular text-right text-ink">
                  {(Number(recommendation.targetServiceLevel) * 100).toFixed(1)}%
                </dd>
                <dt className="text-muted">Order multiple</dt>
                <dd className="num-tabular text-right text-ink">
                  {orderMultiple}
                </dd>
                {effectiveParams ? (
                  <>
                    <dt className="text-muted">Lead time / Shelf life</dt>
                    <dd className="num-tabular text-right text-ink">
                      {effectiveParams.leadTimeDays}d /{" "}
                      {effectiveParams.shelfLifeDays}d
                    </dd>
                  </>
                ) : null}
                <dt className="text-muted">Forecast run</dt>
                <dd className="num-tabular text-right text-ink">
                  #{recommendation.runId}
                </dd>
              </dl>
            ) : null}
          </div>

          {actionError ? (
            <ErrorNotice title={actionError.title} detail={actionError.detail} />
          ) : null}

          {canAct &&
          recommendation.status === "pending" &&
          mode === "edit" ? (
            <form
              onSubmit={handleSaveEdit}
              className="space-y-4 border-t border-line pt-4"
            >
              <div className="space-y-1">
                <p className="text-sm font-medium text-ink">Change quantity</p>
                <p className="text-[length:var(--text-compact)] text-muted">
                  System suggestion: {formatNumber(recommendedQty)}. This item
                  is ordered in multiples of {orderMultiple}.
                </p>
              </div>

              <Field>
                <FieldLabel htmlFor="edit-rec-qty">New quantity</FieldLabel>
                <Input
                  id="edit-rec-qty"
                  type="number"
                  min={0}
                  step={1}
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                  disabled={submitting}
                />
                <FieldHint>Enter a whole number of 0 or greater.</FieldHint>
              </Field>

              <Field>
                <FieldLabel htmlFor="edit-rec-reason">Reason</FieldLabel>
                <Input
                  id="edit-rec-reason"
                  placeholder="Explain why the order quantity was adjusted"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={submitting}
                />
              </Field>

              {formError ? <FieldError>{formError}</FieldError> : null}

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() => {
                    setMode("view");
                    setFormError(null);
                  }}
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={submitting}>
                  {submitting ? "Saving..." : "Save quantity"}
                </Button>
              </div>
            </form>
          ) : null}

          {canAct &&
          recommendation.status === "pending" &&
          mode === "reject" ? (
            <form
              onSubmit={handleConfirmReject}
              className="space-y-4 border-t border-line pt-4"
            >
              <p className="text-sm font-medium text-ink">
                Reject suggestion
              </p>

              <Field>
                <FieldLabel htmlFor="reject-rec-reason">Reason</FieldLabel>
                <Input
                  id="reject-rec-reason"
                  placeholder="Explain why this suggestion is rejected"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={submitting}
                />
              </Field>

              {formError ? <FieldError>{formError}</FieldError> : null}

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() => {
                    setMode("view");
                    setFormError(null);
                  }}
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="reject"
                  disabled={submitting}
                >
                  {submitting ? "Rejecting..." : "Confirm reject"}
                </Button>
              </div>
            </form>
          ) : null}
        </SheetBody>

        {canAct && recommendation.status === "pending" && mode === "view" ? (
          <SheetFooter>
            <Button
              variant="reject"
              onClick={enterRejectMode}
              disabled={submitting}
            >
              Reject
            </Button>
            <Button
              variant="secondary"
              onClick={enterEditMode}
              disabled={submitting}
            >
              Change quantity
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleApprove()}
              disabled={submitting}
            >
              {submitting ? "Approving..." : "Approve"}
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
