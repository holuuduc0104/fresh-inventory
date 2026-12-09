import { cn } from "@/lib/utils";

type RecommendationStatus = "pending" | "approved" | "rejected";

const STATUS_META: Record<
  RecommendationStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className: "text-muted font-normal",
  },
  approved: {
    label: "Approved",
    className: "text-kale font-medium",
  },
  rejected: {
    label: "Rejected",
    className: "text-stockout font-medium",
  },
};

interface StatusTextProps {
  status: RecommendationStatus;
  className?: string;
}

function StatusText({ status, className }: StatusTextProps) {
  const meta = STATUS_META[status];
  return (
    <span
      data-slot="status-text"
      data-status={status}
      className={cn("text-[length:var(--text-compact)] whitespace-nowrap", meta.className, className)}
    >
      {meta.label}
    </span>
  );
}

export { StatusText, type RecommendationStatus, type StatusTextProps };
