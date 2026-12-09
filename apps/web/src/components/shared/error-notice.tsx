import * as React from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

interface ErrorNoticeProps {
  title: string;
  detail: string;
  action?: React.ReactNode;
  className?: string;
}

function ErrorNotice({
  title,
  detail,
  action,
  className,
}: ErrorNoticeProps) {
  return (
    <div
      data-slot="error-notice"
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-[var(--radius-control)] border border-line border-l-[3px] border-l-stockout bg-paper p-4",
        className
      )}
    >
      <AlertCircle
        className="mt-0.5 size-4 shrink-0 text-stockout"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="mt-1 max-w-[70ch] text-[length:var(--text-compact)] text-muted">{detail}</p>
        {action ? <div className="mt-3">{action}</div> : null}
      </div>
    </div>
  );
}

export { ErrorNotice, type ErrorNoticeProps };
