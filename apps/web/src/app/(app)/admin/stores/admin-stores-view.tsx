"use client";

import * as React from "react";
import { AdminGuard } from "@/components/shared/admin-guard";
import { ErrorNotice } from "@/components/shared/error-notice";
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
import { validateStoreForm } from "@/lib/admin-validation";
import { formatApiError, proxyFetch } from "@/lib/api";
import type { Store } from "@/types/api";

function AdminStoresContent() {
  const { add: addToast } = useToast();

  const [stores, setStores] = React.useState<Store[]>([]);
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

  const [editTarget, setEditTarget] = React.useState<Store | null>(null);
  const [editName, setEditName] = React.useState("");
  const [editCity, setEditCity] = React.useState("");
  const [editError, setEditError] = React.useState<string | null>(null);
  const [savingEdit, setSavingEdit] = React.useState(false);

  const [toggleTarget, setToggleTarget] = React.useState<Store | null>(null);
  const [toggling, setToggling] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    proxyFetch<Store[]>("/stores?include_inactive=true")
      .then((data) => {
        if (!active) return;
        setStores(data);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load stores"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  function openEditDialog(store: Store) {
    setEditTarget(store);
    setEditName(store.name);
    setEditCity(store.city);
    setEditError(null);
    setActionError(null);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    const err = validateStoreForm({ name: editName, city: editCity });
    if (err) {
      setEditError(err);
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      await proxyFetch(`/stores/${editTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          city: editCity.trim(),
        }),
      });
      setEditTarget(null);
      addToast({
        title: "Store updated",
        description: editName.trim(),
      });
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (apiErr) {
      setEditError(formatApiError(apiErr, "Could not update store").detail);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmToggle() {
    if (!toggleTarget) return;
    const nextActive = !toggleTarget.isActive;
    setToggling(true);
    setActionError(null);
    try {
      await proxyFetch(`/stores/${toggleTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: nextActive }),
      });
      addToast({
        title: nextActive ? "Store activated" : "Store deactivated",
        description: toggleTarget.name,
      });
      setToggleTarget(null);
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (err) {
      setToggleTarget(null);
      setActionError(
        formatApiError(
          err,
          nextActive ? "Could not activate store" : "Could not deactivate store"
        )
      );
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="max-w-[1040px] space-y-6 pb-12">
      <PageHeader
        title="Stores"
        description="Manage store names, cities, and active status."
      />

      {actionError ? (
        <ErrorNotice title={actionError.title} detail={actionError.detail} />
      ) : null}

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
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>City</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {stores.map((store) => (
              <TableRow key={store.id}>
                <TableCell className="num-tabular whitespace-nowrap text-muted">
                  {store.code}
                </TableCell>
                <TableCell className="font-medium text-ink">
                  {store.name}
                </TableCell>
                <TableCell className="text-ink">{store.city}</TableCell>
                <TableCell className="text-muted">{store.storeType}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <StatusText status={store.isActive ? "active" : "inactive"} />
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  <div className="inline-flex items-center justify-end gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openEditDialog(store)}
                    >
                      Edit
                    </Button>
                    <Button
                      variant={store.isActive ? "reject" : "secondary"}
                      size="sm"
                      onClick={() => {
                        setActionError(null);
                        setToggleTarget(store);
                      }}
                    >
                      {store.isActive ? "Deactivate" : "Activate"}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {/* Edit store Dialog */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open && !savingEdit) setEditTarget(null);
        }}
      >
        <DialogContent>
          {editTarget ? (
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Edit store {editTarget.code}</DialogTitle>
                <DialogDescription>
                  Update the display name and city for this store.
                </DialogDescription>
              </DialogHeader>
              <Field>
                <FieldLabel htmlFor="edit-store-name">Store name</FieldLabel>
                <Input
                  id="edit-store-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  disabled={savingEdit}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-store-city">City</FieldLabel>
                <Input
                  id="edit-store-city"
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                  disabled={savingEdit}
                />
              </Field>
              {editError ? <FieldError>{editError}</FieldError> : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={savingEdit}
                  onClick={() => setEditTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={savingEdit}>
                  {savingEdit ? "Saving..." : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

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
                    ? `Deactivate ${toggleTarget.name}?`
                    : `Activate ${toggleTarget.name}?`}
                </DialogTitle>
                <DialogDescription>
                  {toggleTarget.isActive
                    ? "Inactive stores are excluded from future forecasts. Stores with open purchase orders cannot be deactivated."
                    : "Active stores are included in future forecast runs."}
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
    </div>
  );
}

export function AdminStoresView() {
  return (
    <AdminGuard title="Stores">
      <AdminStoresContent />
    </AdminGuard>
  );
}
