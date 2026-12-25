"use client";

import * as React from "react";
import { useSession } from "@/components/layout/session-provider";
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
import {
  Field,
  FieldError,
  FieldHint,
  FieldLabel,
  Input,
} from "@/components/ui/input";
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
import { useToast } from "@/components/ui/toast";
import {
  validateCreateUser,
  validateResetPassword,
} from "@/lib/admin-validation";
import { formatApiError, proxyFetch } from "@/lib/api";
import { formatRoleLabel, storeLabel } from "@/lib/format";
import type { AdminUserItem, Store, UserRole } from "@/types/api";

const ROLE_OPTIONS: Array<{ value: UserRole; label: string }> = [
  { value: "admin", label: "Administrator" },
  { value: "inventory_manager", label: "Inventory manager" },
  { value: "purchasing_staff", label: "Purchasing staff" },
];

function AdminUsersContent() {
  const { user: currentUser } = useSession();
  const { add: addToast } = useToast();

  const [users, setUsers] = React.useState<AdminUserItem[]>([]);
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

  // Add user Dialog
  const [addOpen, setAddOpen] = React.useState(false);
  const [addName, setAddName] = React.useState("");
  const [addEmail, setAddEmail] = React.useState("");
  const [addRole, setAddRole] = React.useState<UserRole>("purchasing_staff");
  const [addStoreId, setAddStoreId] = React.useState("all");
  const [addPassword, setAddPassword] = React.useState("");
  const [addError, setAddError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  // Edit user Dialog
  const [editTarget, setEditTarget] = React.useState<AdminUserItem | null>(null);
  const [editName, setEditName] = React.useState("");
  const [editRole, setEditRole] = React.useState<UserRole>("purchasing_staff");
  const [editStoreId, setEditStoreId] = React.useState("all");
  const [editError, setEditError] = React.useState<string | null>(null);
  const [savingEdit, setSavingEdit] = React.useState(false);

  // Reset password Dialog
  const [resetTarget, setResetTarget] = React.useState<AdminUserItem | null>(
    null
  );
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [resetError, setResetError] = React.useState<string | null>(null);
  const [resetting, setResetting] = React.useState(false);

  // Lock / Unlock Dialog
  const [lockTarget, setLockTarget] = React.useState<AdminUserItem | null>(null);
  const [locking, setLocking] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    Promise.all([
      proxyFetch<AdminUserItem[]>("/users"),
      proxyFetch<Store[]>("/stores?include_inactive=true"),
    ])
      .then(([usersData, storesData]) => {
        if (!active) return;
        setUsers(usersData);
        setStores(storesData);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(formatApiError(err, "Could not load users"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  const storeMap = React.useMemo(() => {
    const map = new Map<number, Store>();
    for (const s of stores) map.set(s.id, s);
    return map;
  }, [stores]);

  function openAddDialog() {
    setAddName("");
    setAddEmail("");
    setAddRole("purchasing_staff");
    setAddStoreId("all");
    setAddPassword("");
    setAddError(null);
    setActionError(null);
    setAddOpen(true);
  }

  function closeAddDialog() {
    setAddPassword("");
    setAddError(null);
    setAddOpen(false);
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    const err = validateCreateUser({
      name: addName,
      email: addEmail,
      password: addPassword,
    });
    if (err) {
      setAddError(err);
      return;
    }

    setCreating(true);
    setAddError(null);
    try {
      await proxyFetch("/users", {
        method: "POST",
        body: JSON.stringify({
          name: addName.trim(),
          email: addEmail.trim(),
          role: addRole,
          store_id: addStoreId === "all" ? null : Number(addStoreId),
          password: addPassword,
        }),
      });
      setAddPassword("");
      setAddOpen(false);
      addToast({
        title: "User created",
        description: addEmail.trim(),
      });
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (apiErr) {
      setAddError(formatApiError(apiErr, "Could not create user").detail);
    } finally {
      setCreating(false);
    }
  }

  function openEditDialog(user: AdminUserItem) {
    setEditTarget(user);
    setEditName(user.name);
    setEditRole(user.role);
    setEditStoreId(user.storeId ? String(user.storeId) : "all");
    setEditError(null);
    setActionError(null);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    if (!editName.trim()) {
      setEditError("Enter the user's full name.");
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      await proxyFetch(`/users/${editTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          role: editRole,
          store_id: editStoreId === "all" ? null : Number(editStoreId),
        }),
      });
      setEditTarget(null);
      addToast({
        title: "User updated",
        description: editName.trim(),
      });
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (apiErr) {
      setEditError(formatApiError(apiErr, "Could not update user").detail);
    } finally {
      setSavingEdit(false);
    }
  }

  function openResetDialog(user: AdminUserItem) {
    setResetTarget(user);
    setNewPassword("");
    setConfirmPassword("");
    setResetError(null);
    setActionError(null);
  }

  function closeResetDialog() {
    setNewPassword("");
    setConfirmPassword("");
    setResetError(null);
    setResetTarget(null);
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    const err = validateResetPassword(newPassword, confirmPassword);
    if (err) {
      setResetError(err);
      return;
    }

    setResetting(true);
    setResetError(null);
    try {
      await proxyFetch(`/users/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ new_password: newPassword }),
      });
      const targetName = resetTarget.name;
      setNewPassword("");
      setConfirmPassword("");
      setResetTarget(null);
      addToast({
        title: "Password reset",
        description: `Updated password for ${targetName}.`,
      });
    } catch (apiErr) {
      setResetError(formatApiError(apiErr, "Could not reset password").detail);
    } finally {
      setResetting(false);
    }
  }

  async function handleConfirmLock() {
    if (!lockTarget) return;
    const nextActive = !lockTarget.isActive;
    setLocking(true);
    setActionError(null);
    try {
      await proxyFetch(`/users/${lockTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: nextActive }),
      });
      addToast({
        title: nextActive ? "User unlocked" : "User locked",
        description: lockTarget.name,
      });
      setLockTarget(null);
      setLoading(true);
      setReloadTick((t) => t + 1);
    } catch (apiErr) {
      setLockTarget(null);
      setActionError(
        formatApiError(
          apiErr,
          nextActive ? "Could not unlock user" : "Could not lock user"
        )
      );
    } finally {
      setLocking(false);
    }
  }

  function resolveStoreLabel(val: string): string {
    if (val === "all") return "All stores";
    const s = storeMap.get(Number(val));
    return s ? storeLabel(s) : `Store ${val}`;
  }

  return (
    <div className="max-w-[1160px] space-y-6 pb-12">
      <PageHeader
        title="Users"
        description="Manage user accounts, roles, access status, and passwords."
        actions={
          <Button variant="primary" onClick={openAddDialog}>
            Add user
          </Button>
        }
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
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Store</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => {
              const isSelf = currentUser?.id === u.id;
              const assignedStore =
                u.storeId !== null ? storeMap.get(u.storeId) : null;
              return (
                <TableRow key={u.id}>
                  <TableCell className="font-medium text-ink">
                    {u.name}
                    {isSelf ? (
                      <span className="ml-2 text-xs font-normal text-muted">
                        (You)
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-muted">{u.email}</TableCell>
                  <TableCell className="whitespace-nowrap text-ink">
                    {formatRoleLabel(u.role)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted">
                    {assignedStore
                      ? storeLabel(assignedStore)
                      : u.storeId !== null
                        ? `Store ${u.storeId}`
                        : "All stores"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusText status={u.isActive ? "active" : "locked"} />
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditDialog(u)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openResetDialog(u)}
                      >
                        Reset password
                      </Button>
                      <Button
                        variant={u.isActive ? "reject" : "secondary"}
                        size="sm"
                        disabled={isSelf}
                        onClick={() => {
                          setActionError(null);
                          setLockTarget(u);
                        }}
                      >
                        {u.isActive ? "Lock" : "Unlock"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {/* Add user Dialog */}
      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          if (!open && !creating) closeAddDialog();
        }}
      >
        <DialogContent>
          <form onSubmit={handleCreateUser} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add user</DialogTitle>
              <DialogDescription>
                Create a new account and assign its role.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="add-user-name">Full name</FieldLabel>
              <Input
                id="add-user-name"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                disabled={creating}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="add-user-email">Email</FieldLabel>
              <Input
                id="add-user-email"
                type="email"
                value={addEmail}
                onChange={(e) => setAddEmail(e.target.value)}
                disabled={creating}
              />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="add-user-role">Role</FieldLabel>
                <Select
                  value={addRole}
                  onValueChange={(val) =>
                    setAddRole((val as UserRole) ?? "purchasing_staff")
                  }
                >
                  <SelectTrigger id="add-user-role">
                    <SelectValue>{() => formatRoleLabel(addRole)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_OPTIONS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="add-user-store">Store</FieldLabel>
                <Select
                  value={addStoreId}
                  onValueChange={(val) => setAddStoreId(val ?? "all")}
                >
                  <SelectTrigger id="add-user-store">
                    <SelectValue>
                      {() => resolveStoreLabel(addStoreId)}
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
            </div>
            <Field>
              <FieldLabel htmlFor="add-user-password">Password</FieldLabel>
              <Input
                id="add-user-password"
                type="password"
                value={addPassword}
                onChange={(e) => setAddPassword(e.target.value)}
                disabled={creating}
              />
              <FieldHint>Minimum 10 characters.</FieldHint>
            </Field>
            {addError ? <FieldError>{addError}</FieldError> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={creating}
                onClick={closeAddDialog}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={creating}>
                {creating ? "Creating..." : "Create user"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit user Dialog */}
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
                <DialogTitle>Edit {editTarget.name}</DialogTitle>
                <DialogDescription>{editTarget.email}</DialogDescription>
              </DialogHeader>
              <Field>
                <FieldLabel htmlFor="edit-user-name">Full name</FieldLabel>
                <Input
                  id="edit-user-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  disabled={savingEdit}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-user-role">Role</FieldLabel>
                <Select
                  value={editRole}
                  disabled={currentUser?.id === editTarget.id}
                  onValueChange={(val) =>
                    setEditRole((val as UserRole) ?? editTarget.role)
                  }
                >
                  <SelectTrigger id="edit-user-role">
                    <SelectValue>{() => formatRoleLabel(editRole)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_OPTIONS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {currentUser?.id === editTarget.id ? (
                  <FieldHint>You cannot change your own role.</FieldHint>
                ) : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-user-store">Store</FieldLabel>
                <Select
                  value={editStoreId}
                  onValueChange={(val) => setEditStoreId(val ?? "all")}
                >
                  <SelectTrigger id="edit-user-store">
                    <SelectValue>
                      {() => resolveStoreLabel(editStoreId)}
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

      {/* Reset password Dialog */}
      <Dialog
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open && !resetting) closeResetDialog();
        }}
      >
        <DialogContent>
          {resetTarget ? (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Reset password for {resetTarget.name}</DialogTitle>
                <DialogDescription>
                  Enter a new password. It is stored hashed and will not be
                  shown again after saving.
                </DialogDescription>
              </DialogHeader>
              <Field>
                <FieldLabel htmlFor="reset-new-password">
                  New password
                </FieldLabel>
                <Input
                  id="reset-new-password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={resetting}
                />
                <FieldHint>Minimum 10 characters.</FieldHint>
              </Field>
              <Field>
                <FieldLabel htmlFor="reset-confirm-password">
                  Confirm password
                </FieldLabel>
                <Input
                  id="reset-confirm-password"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={resetting}
                />
              </Field>
              {resetError ? <FieldError>{resetError}</FieldError> : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={resetting}
                  onClick={closeResetDialog}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={resetting}>
                  {resetting ? "Resetting..." : "Reset password"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Lock / Unlock Dialog */}
      <Dialog
        open={lockTarget !== null}
        onOpenChange={(open) => {
          if (!open && !locking) setLockTarget(null);
        }}
      >
        <DialogContent>
          {lockTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {lockTarget.isActive
                    ? `Lock ${lockTarget.name}?`
                    : `Unlock ${lockTarget.name}?`}
                </DialogTitle>
                <DialogDescription>
                  {lockTarget.isActive
                    ? "Locked users cannot sign in and any active session is rejected on the next request."
                    : "Unlocked users can sign in again immediately."}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="secondary"
                  disabled={locking}
                  onClick={() => setLockTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant={lockTarget.isActive ? "reject" : "primary"}
                  disabled={locking}
                  onClick={() => void handleConfirmLock()}
                >
                  {locking
                    ? "Saving..."
                    : lockTarget.isActive
                      ? "Lock user"
                      : "Unlock user"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AdminUsersView() {
  return (
    <AdminGuard title="Users">
      <AdminUsersContent />
    </AdminGuard>
  );
}
