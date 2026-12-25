import { cn } from "@/lib/utils";

type StatusValue =
  | "pending"
  | "approved"
  | "ordered"
  | "rejected"
  | "partially_received"
  | "received"
  | "cancelled"
  | "active"
  | "inactive"
  | "locked";

type RecommendationStatus = StatusValue;

const STATUS_META: Record<StatusValue, { label: string; className: string }> = {
  pending: {
    label: "Pending",
    className: "text-muted font-normal",
  },
  approved: {
    label: "Approved",
    className: "text-kale font-medium",
  },
  ordered: {
    label: "Ordered",
    className: "text-ink font-medium",
  },
  partially_received: {
    label: "Partly received",
    className: "text-expiry font-medium",
  },
  received: {
    label: "Received",
    className: "text-kale font-medium",
  },
  cancelled: {
    label: "Cancelled",
    className: "text-muted font-normal",
  },
  rejected: {
    label: "Rejected",
    className: "text-stockout font-medium",
  },
  active: {
    label: "Active",
    className: "text-kale font-medium",
  },
  inactive: {
    label: "Inactive",
    className: "text-muted font-normal",
  },
  locked: {
    label: "Locked",
    className: "text-stockout font-medium",
  },
};

interface StatusTextProps {
  status: StatusValue;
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

export {
  StatusText,
  type StatusValue,
  type RecommendationStatus,
  type StatusTextProps,
};
