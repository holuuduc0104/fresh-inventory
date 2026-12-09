import * as React from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  title: string;
  guidance: string;
  action?: React.ReactNode;
  className?: string;
}

function EmptyState({
  title,
  guidance,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "border border-line bg-paper px-6 py-8 text-left",
        className
      )}
    >
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1.5 max-w-[70ch] text-sm text-muted">{guidance}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export { EmptyState, type EmptyStateProps };
