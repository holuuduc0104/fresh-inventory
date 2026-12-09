"use client";

import * as React from "react";
import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

function ToastProvider({ children }: { children: React.ReactNode }) {
  return (
    <ToastPrimitive.Provider timeout={4000}>
      {children}
      <ToastViewport />
    </ToastPrimitive.Provider>
  );
}

function ToastViewport() {
  const { toasts } = ToastPrimitive.useToastManager();
  return (
    <ToastPrimitive.Portal>
      <ToastPrimitive.Viewport
        data-slot="toast-viewport"
        className="fixed right-6 bottom-6 z-50 flex w-[calc(100vw-3rem)] max-w-sm flex-col gap-2 outline-none"
      >
        {toasts.map((toast) => {
          const isError = toast.type === "error";
          return (
            <ToastPrimitive.Root
              key={toast.id}
              toast={toast}
              data-slot="toast-root"
              className={cn(
                "flex items-start justify-between gap-3 rounded-[var(--radius-surface)] border border-line border-l-[3px] bg-paper p-3.5 text-ink shadow-[var(--shadow-floating)]",
                isError ? "border-l-stockout" : "border-l-kale"
              )}
            >
              <ToastPrimitive.Content className="flex min-w-0 flex-1 flex-col gap-0.5">
                {toast.title ? (
                  <ToastPrimitive.Title className="text-sm font-medium text-ink">
                    {toast.title}
                  </ToastPrimitive.Title>
                ) : null}
                {toast.description ? (
                  <ToastPrimitive.Description className="text-[length:var(--text-compact)] text-muted">
                    {toast.description}
                  </ToastPrimitive.Description>
                ) : null}
              </ToastPrimitive.Content>
              <ToastPrimitive.Close
                aria-label="Dismiss notification"
                className="inline-flex size-8 min-h-8 min-w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-muted transition-colors hover:bg-row-hover hover:text-ink outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2"
              >
                <X className="size-4" strokeWidth={1.5} />
              </ToastPrimitive.Close>
            </ToastPrimitive.Root>
          );
        })}
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Portal>
  );
}

const useToast = ToastPrimitive.useToastManager;

export { ToastProvider, ToastViewport, useToast };
