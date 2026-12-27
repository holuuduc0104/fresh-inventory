"use client";

import * as React from "react";
import { AdminGuard } from "@/components/shared/admin-guard";
import { EmptyState } from "@/components/shared/empty-state";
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
import { Field, FieldError, FieldLabel, Input } from "@/components/ui/input";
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
import { useToast } from "@/components/ui/toast";
import {
  validateProductParameters,
  type ProductParameterDraft,
} from "@/lib/admin-validation";
import { formatApiError, proxyFetch } from "@/lib/api";
import { familyLabel, productLabel, storeLabel } from "@/lib/format";
import type {
  AdminProductItem,
  AdminProductParameter,
  PaginatedResponse,
  Store,
} from "@/types/api";

const PAGE_LIMIT = 20;
const FAMILY_CODES = ["BREAD/BAKERY", "DAIRY", "DELI", "EGGS", "POULTRY"];

function toDraft(param: AdminProductParameter | null): ProductParameterDraft {
  return {
    leadTimeDays: param ? String(param.leadTimeDays) : "1",
    shelfLifeDays: param ? String(param.shelfLifeDays) : "3",
    shortageCost: param ? String(Number(param.shortageCost)) : "2",
    wasteCost: param ? String(Number(param.wasteCost)) : "1",
    orderMultiple: param ? String(param.orderMultiple) : "1",
  };
}

function AdminProductsContent() {
  const { add: addToast } = useToast();

  const [stores, setStores] = React.useState<Store[]>([]);
  const [familyFilter, setFamilyFilter] = React.useState("all");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [searchInput, setSearchInput] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [page, setPage] = React.useState(1);

  const [items, setItems] = React.useState<AdminProductItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [actionError, setActionError] = React.useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [reloadTick, setReloadTick] = React.useState(0);

  // Deactivate / Activate dialog
  const [toggleTarget, setToggleTarget] =
    React.useState<AdminProductItem | null>(null);
  const [toggling, setToggling] = React.useState(false);

  // Parameters Sheet
  const [editProduct, setEditProduct] = React.useState<AdminProductItem | null>(
    null
  );
  const [defaultDraft, setDefaultDraft] = React.useState<ProductParameterDraft>(
    toDraft(null)
  );
  const [defaultFormError, setDefaultFormError] = React.useState<string | null>(
    null
  );
  const [savingDefault, setSavingDefault] = React.useState(false);

  // Store override inline add/edit
  const [overrideId, setOverrideId] = React.useState<number | null>(null);
  const [overrideStoreId, setOverrideStoreId] = React.useState<string>("");
  const [overrideDraft, setOverrideDraft] =
    React.useState<ProductParameterDraft>(toDraft(null));
  const [overrideFormError, setOverrideFormError] = React.useState<
    string | null
  >(null);
  const [savingOverride, setSavingOverride] = React.useState(false);
  const [showAddOverride, setShowAddOverride] = React.useState(false);

  React.useEffect(() => {
    const handle = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  React.useEffect(() => {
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
  }, []);

  React.useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(PAGE_LIMIT));
    params.set("include_inactive", statusFilter === "active" ? "false" : "true");
    if (familyFilter !== "all") params.set("family", familyFilter);
    if (searchQuery) params.set("q", searchQuery);

    proxyFetch<PaginatedResponse<AdminProductItem>>(
      `/products?${params.toString()}`
    )
      .then((res) => {
        if (!active) return;
        const filtered =
          statusFilter === "inactive"
            ? res.items.filter((p) => !p.isActive)
            : res.items;
        setItems(filtered);
        setTotal(statusFilter === "inactive" ? filtered.length : res.total);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load products"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, familyFilter, statusFilter, searchQuery, reloadTick]);

  function openParametersSheet(product: AdminProductItem) {
    setEditProduct(product);
    setDefaultDraft(toDraft(product.default_parameters));
    setDefaultFormError(null);
    setOverrideId(null);
    setOverrideStoreId("");
    setShowAddOverride(false);
    setOverrideFormError(null);
    setActionError(null);
  }

  async function refreshSingleProduct(productId: number) {
    const fresh = await proxyFetch<AdminProductItem>(`/products/${productId}`);
    setEditProduct(fresh);
    setDefaultDraft(toDraft(fresh.default_parameters));
    setReloadTick((t) => t + 1);
  }

  async function handleConfirmToggle() {
    if (!toggleTarget) return;
    const nextActive = !toggleTarget.isActive;
    setToggling(true);
    setActionError(null);
    try {
      await proxyFetch(`/products/${toggleTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: nextActive }),
      });
      addToast({
        title: nextActive ? "Product activated" : "Product deactivated",
        description: productLabel(toggleTarget),
      });
      setToggleTarget(null);
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (err) {
      setToggleTarget(null);
      setActionError(
        formatApiError(
          err,
          nextActive
            ? "Could not activate product"
            : "Could not deactivate product"
        )
      );
    } finally {
      setToggling(false);
    }
  }

  async function handleSaveDefault(e: React.FormEvent) {
    e.preventDefault();
    if (!editProduct) return;
    const parsed = validateProductParameters(defaultDraft);
    if (parsed.error || !parsed.value) {
      setDefaultFormError(parsed.error);
      return;
    }

    setSavingDefault(true);
    setDefaultFormError(null);
    try {
      if (editProduct.default_parameters) {
        await proxyFetch(
          `/product-parameters/${editProduct.default_parameters.id}`,
          {
            method: "PATCH",
            body: JSON.stringify(parsed.value),
          }
        );
      } else {
        await proxyFetch("/product-parameters", {
          method: "POST",
          body: JSON.stringify({
            product_id: editProduct.id,
            store_id: null,
            ...parsed.value,
          }),
        });
      }
      await refreshSingleProduct(editProduct.id);
      addToast({
        title: "Parameters saved",
        description: `Default rules updated for ${productLabel(editProduct)}.`,
      });
    } catch (err) {
      setDefaultFormError(
        formatApiError(err, "Could not save parameters").detail
      );
    } finally {
      setSavingDefault(false);
    }
  }

  async function handleSaveOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!editProduct) return;
    if (!overrideId && !overrideStoreId) {
      setOverrideFormError("Select a store.");
      return;
    }
    const parsed = validateProductParameters(overrideDraft);
    if (parsed.error || !parsed.value) {
      setOverrideFormError(parsed.error);
      return;
    }

    setSavingOverride(true);
    setOverrideFormError(null);
    try {
      if (overrideId) {
        await proxyFetch(`/product-parameters/${overrideId}`, {
          method: "PATCH",
          body: JSON.stringify(parsed.value),
        });
      } else {
        await proxyFetch("/product-parameters", {
          method: "POST",
          body: JSON.stringify({
            product_id: editProduct.id,
            store_id: Number(overrideStoreId),
            ...parsed.value,
          }),
        });
      }
      setOverrideId(null);
      setOverrideStoreId("");
      setShowAddOverride(false);
      await refreshSingleProduct(editProduct.id);
      addToast({
        title: "Store override saved",
        description: productLabel(editProduct),
      });
    } catch (err) {
      setOverrideFormError(
        formatApiError(err, "Could not save store override").detail
      );
    } finally {
      setSavingOverride(false);
    }
  }

  async function handleRemoveOverride(paramId: number) {
    if (!editProduct) return;
    setSavingOverride(true);
    setOverrideFormError(null);
    try {
      await proxyFetch(`/product-parameters/${paramId}`, {
        method: "DELETE",
      });
      await refreshSingleProduct(editProduct.id);
      addToast({
        title: "Store override removed",
        description: productLabel(editProduct),
      });
    } catch (err) {
      setOverrideFormError(
        formatApiError(err, "Could not remove store override").detail
      );
    } finally {
      setSavingOverride(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const rangeEnd = Math.min(total, page * PAGE_LIMIT);
  const hasFilters =
    familyFilter !== "all" || statusFilter !== "all" || searchQuery !== "";

  const availableOverrideStores = React.useMemo(() => {
    if (!editProduct) return [];
    const existingStoreIds = new Set(
      editProduct.store_overrides.map((o) => o.storeId)
    );
    return stores.filter((s) => !existingStoreIds.has(s.id));
  }, [editProduct, stores]);

  const selectedFamilyLabel =
    familyFilter === "all" ? "All families" : familyLabel(familyFilter);
  const selectedStatusLabel =
    statusFilter === "active"
      ? "Active only"
      : statusFilter === "inactive"
        ? "Inactive only"
        : "All statuses";

  return (
    <div className="max-w-[1160px] space-y-6 pb-12">
      <PageHeader
        title="Products"
        description="Manage perishable items, active status, and operational parameters."
      />

      {actionError ? (
        <ErrorNotice title={actionError.title} detail={actionError.detail} />
      ) : null}

      <div className="border border-line bg-paper p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="admin-prod-family">Product family</FieldLabel>
            <Select
              value={familyFilter}
              onValueChange={(val) => {
                setFamilyFilter(val ?? "all");
                setPage(1);
                setLoading(true);
              }}
            >
              <SelectTrigger id="admin-prod-family">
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
            <FieldLabel htmlFor="admin-prod-status">Status</FieldLabel>
            <Select
              value={statusFilter}
              onValueChange={(val) => {
                setStatusFilter(val ?? "all");
                setPage(1);
                setLoading(true);
              }}
            >
              <SelectTrigger id="admin-prod-status">
                <SelectValue>{() => selectedStatusLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="active">Active only</SelectItem>
                <SelectItem value="inactive">Inactive only</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="admin-prod-search">Search item</FieldLabel>
            <Input
              id="admin-prod-search"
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
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                setFamilyFilter("all");
                setStatusFilter("all");
                setSearchInput("");
                setSearchQuery("");
                setPage(1);
                setLoading(true);
              }}
            >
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
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No products match these filters"
          guidance="Adjust or reset your filters to view products."
          action={
            hasFilters ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setFamilyFilter("all");
                  setStatusFilter("all");
                  setSearchInput("");
                  setSearchQuery("");
                  setPage(1);
                  setLoading(true);
                }}
              >
                Reset filters
              </Button>
            ) : undefined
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
                <TableHead>SKU</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Family</TableHead>
                <TableHead className="text-right">Lead time</TableHead>
                <TableHead className="text-right">Shelf life</TableHead>
                <TableHead className="text-right">Order multiple</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((product) => {
                const def = product.default_parameters;
                return (
                  <TableRow key={product.id}>
                    <TableCell className="num-tabular whitespace-nowrap text-muted">
                      {product.sku}
                    </TableCell>
                    <TableCell className="font-medium text-ink">
                      {productLabel(product)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted">
                      {familyLabel(product.category)}
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={def?.leadTimeDays ?? null}
                        fixedDecimals={0}
                        unit="d"
                      />
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={def?.shelfLifeDays ?? null}
                        fixedDecimals={0}
                        unit="d"
                      />
                    </TableCell>
                    <TableCell>
                      <NumberCell
                        value={def?.orderMultiple ?? null}
                        fixedDecimals={0}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusText
                        status={product.isActive ? "active" : "inactive"}
                      />
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openParametersSheet(product)}
                        >
                          Edit parameters
                        </Button>
                        <Button
                          variant={product.isActive ? "reject" : "secondary"}
                          size="sm"
                          onClick={() => setToggleTarget(product)}
                        >
                          {product.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      </div>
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

      {/* Deactivate / Activate Dialog */}
      <Dialog
        open={toggleTarget !== null}
        onOpenChange={(open) => {
          if (!open && !toggling) setToggleTarget(null);
        }}
      >
        <DialogContent>
          {toggleTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {toggleTarget.isActive
                    ? `Deactivate ${productLabel(toggleTarget)}?`
                    : `Activate ${productLabel(toggleTarget)}?`}
                </DialogTitle>
                <DialogDescription>
                  {toggleTarget.isActive
                    ? "Inactive products are excluded from future forecasts. Products with open purchase orders or pending suggestions cannot be deactivated."
                    : "Active products are included in future forecast runs."}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="secondary"
                  disabled={toggling}
                  onClick={() => setToggleTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant={toggleTarget.isActive ? "reject" : "primary"}
                  disabled={toggling}
                  onClick={() => void handleConfirmToggle()}
                >
                  {toggling
                    ? "Saving..."
                    : toggleTarget.isActive
                      ? "Deactivate"
                      : "Activate"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Edit Parameters Sheet */}
      <Sheet
        open={editProduct !== null}
        onOpenChange={(open) => {
          if (!open) setEditProduct(null);
        }}
      >
        <SheetContent>
          {editProduct ? (
            <>
              <SheetHeader>
                <SheetTitle>{productLabel(editProduct)}</SheetTitle>
                <SheetDescription>
                  {familyLabel(editProduct.category)}, SKU {editProduct.sku}
                </SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-6">
                <form onSubmit={handleSaveDefault} className="space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">
                      Default parameters
                    </h3>
                    <p className="mt-0.5 text-[length:var(--text-compact)] text-muted">
                      Applied to all stores unless a store override exists.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <Field>
                      <FieldLabel htmlFor="def-lead">Lead time (days)</FieldLabel>
                      <Input
                        id="def-lead"
                        type="number"
                        min={1}
                        step={1}
                        value={defaultDraft.leadTimeDays}
                        onChange={(e) =>
                          setDefaultDraft((d) => ({
                            ...d,
                            leadTimeDays: e.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="def-shelf">
                        Shelf life (days)
                      </FieldLabel>
                      <Input
                        id="def-shelf"
                        type="number"
                        min={1}
                        step={1}
                        value={defaultDraft.shelfLifeDays}
                        onChange={(e) =>
                          setDefaultDraft((d) => ({
                            ...d,
                            shelfLifeDays: e.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="def-shortage">
                        Shortage cost
                      </FieldLabel>
                      <Input
                        id="def-shortage"
                        type="number"
                        min={0.01}
                        step="any"
                        value={defaultDraft.shortageCost}
                        onChange={(e) =>
                          setDefaultDraft((d) => ({
                            ...d,
                            shortageCost: e.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="def-waste">Waste cost</FieldLabel>
                      <Input
                        id="def-waste"
                        type="number"
                        min={0.01}
                        step="any"
                        value={defaultDraft.wasteCost}
                        onChange={(e) =>
                          setDefaultDraft((d) => ({
                            ...d,
                            wasteCost: e.target.value,
                          }))
                        }
                      />
                    </Field>
                  </div>

                  <Field>
                    <FieldLabel htmlFor="def-multiple">
                      Order multiple
                    </FieldLabel>
                    <Input
                      id="def-multiple"
                      type="number"
                      min={1}
                      step={1}
                      value={defaultDraft.orderMultiple}
                      onChange={(e) =>
                        setDefaultDraft((d) => ({
                          ...d,
                          orderMultiple: e.target.value,
                        }))
                      }
                    />
                  </Field>

                  {defaultFormError ? (
                    <FieldError>{defaultFormError}</FieldError>
                  ) : null}

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={savingDefault}
                    >
                      {savingDefault ? "Saving..." : "Save defaults"}
                    </Button>
                  </div>
                </form>

                <div className="space-y-3 border-t border-line pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-ink">
                        Store overrides
                      </h3>
                      <p className="mt-0.5 text-[length:var(--text-compact)] text-muted">
                        Optional rules for individual stores.
                      </p>
                    </div>
                    {availableOverrideStores.length > 0 &&
                    !showAddOverride &&
                    overrideId === null ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setShowAddOverride(true);
                          setOverrideId(null);
                          setOverrideStoreId(
                            String(availableOverrideStores[0].id)
                          );
                          setOverrideDraft(
                            toDraft(editProduct.default_parameters)
                          );
                          setOverrideFormError(null);
                        }}
                      >
                        Add store override
                      </Button>
                    ) : null}
                  </div>

                  {editProduct.store_overrides.length === 0 &&
                  !showAddOverride ? (
                    <p className="text-[length:var(--text-compact)] text-muted">
                      No store-specific overrides configured.
                    </p>
                  ) : null}

                  {editProduct.store_overrides.map((ov) => (
                    <div
                      key={ov.id}
                      className="flex items-center justify-between gap-3 border border-line bg-page px-3 py-2.5 text-[length:var(--text-compact)]"
                    >
                      <div>
                        <div className="font-medium text-ink">
                          {ov.store
                            ? storeLabel(ov.store)
                            : `Store ${ov.storeId}`}
                        </div>
                        <div className="num-tabular text-muted">
                          Lead {ov.leadTimeDays}d, Shelf {ov.shelfLifeDays}d,
                          Multiple {ov.orderMultiple}, Costs{" "}
                          {Number(ov.shortageCost)} / {Number(ov.wasteCost)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          variant="quiet"
                          size="sm"
                          disabled={savingOverride}
                          onClick={() => {
                            setShowAddOverride(false);
                            setOverrideId(ov.id);
                            setOverrideStoreId(String(ov.storeId ?? ""));
                            setOverrideDraft(toDraft(ov));
                            setOverrideFormError(null);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          disabled={savingOverride}
                          onClick={() => void handleRemoveOverride(ov.id)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  ))}

                  {showAddOverride || overrideId !== null ? (
                    <form
                      onSubmit={handleSaveOverride}
                      className="space-y-3 border border-line bg-page p-3"
                    >
                      <div className="text-xs font-medium text-ink">
                        {overrideId
                          ? "Edit store override"
                          : "New store override"}
                      </div>
                      {!overrideId ? (
                        <Field>
                          <FieldLabel htmlFor="ov-store">Store</FieldLabel>
                          <Select
                            value={overrideStoreId}
                            onValueChange={(val) =>
                              setOverrideStoreId(val ?? "")
                            }
                          >
                            <SelectTrigger id="ov-store">
                              <SelectValue>
                                {(val: string) => {
                                  const s = availableOverrideStores.find(
                                    (st) => String(st.id) === val
                                  );
                                  return s ? storeLabel(s) : "Select store";
                                }}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {availableOverrideStores.map((s) => (
                                <SelectItem key={s.id} value={String(s.id)}>
                                  {storeLabel(s)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                      ) : null}

                      <div className="grid grid-cols-2 gap-2.5">
                        <Field>
                          <FieldLabel htmlFor="ov-lead">Lead (d)</FieldLabel>
                          <Input
                            id="ov-lead"
                            type="number"
                            min={1}
                            step={1}
                            value={overrideDraft.leadTimeDays}
                            onChange={(e) =>
                              setOverrideDraft((d) => ({
                                ...d,
                                leadTimeDays: e.target.value,
                              }))
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="ov-shelf">Shelf (d)</FieldLabel>
                          <Input
                            id="ov-shelf"
                            type="number"
                            min={1}
                            step={1}
                            value={overrideDraft.shelfLifeDays}
                            onChange={(e) =>
                              setOverrideDraft((d) => ({
                                ...d,
                                shelfLifeDays: e.target.value,
                              }))
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="ov-shortage">
                            Shortage cost
                          </FieldLabel>
                          <Input
                            id="ov-shortage"
                            type="number"
                            min={0.01}
                            step="any"
                            value={overrideDraft.shortageCost}
                            onChange={(e) =>
                              setOverrideDraft((d) => ({
                                ...d,
                                shortageCost: e.target.value,
                              }))
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="ov-waste">Waste cost</FieldLabel>
                          <Input
                            id="ov-waste"
                            type="number"
                            min={0.01}
                            step="any"
                            value={overrideDraft.wasteCost}
                            onChange={(e) =>
                              setOverrideDraft((d) => ({
                                ...d,
                                wasteCost: e.target.value,
                              }))
                            }
                          />
                        </Field>
                      </div>
                      <Field>
                        <FieldLabel htmlFor="ov-multiple">
                          Order multiple
                        </FieldLabel>
                        <Input
                          id="ov-multiple"
                          type="number"
                          min={1}
                          step={1}
                          value={overrideDraft.orderMultiple}
                          onChange={(e) =>
                            setOverrideDraft((d) => ({
                              ...d,
                              orderMultiple: e.target.value,
                            }))
                          }
                        />
                      </Field>
                      {overrideFormError ? (
                        <FieldError>{overrideFormError}</FieldError>
                      ) : null}
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="quiet"
                          size="sm"
                          disabled={savingOverride}
                          onClick={() => {
                            setShowAddOverride(false);
                            setOverrideId(null);
                            setOverrideFormError(null);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          size="sm"
                          disabled={savingOverride}
                        >
                          {savingOverride ? "Saving..." : "Save override"}
                        </Button>
                      </div>
                    </form>
                  ) : null}
                </div>
              </SheetBody>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export function AdminProductsView() {
  return (
    <AdminGuard title="Products">
      <AdminProductsContent />
    </AdminGuard>
  );
}
