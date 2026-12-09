import { cn } from "@/lib/utils";

type RiskFlag = "stockout" | "expiry" | "overstock" | "normal";

const FLAG_META: Record<
  RiskFlag,
  { defaultLabel: string; colorClass: string }
> = {
  stockout: {
    defaultLabel: "Stockout",
    colorClass: "text-stockout",
  },
  expiry: {
    defaultLabel: "Expiry",
    colorClass: "text-expiry",
  },
  overstock: {
    defaultLabel: "Overstock",
    colorClass: "text-overstock",
  },
  normal: {
    defaultLabel: "Normal",
    colorClass: "text-normal",
  },
};

function FlagShape({ flag }: { flag: RiskFlag }) {
  switch (flag) {
    case "stockout":
      return (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className="shrink-0"
        >
          <polygon points="5,1 9,9 1,9" fill="currentColor" />
        </svg>
      );
    case "expiry":
      return (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className="shrink-0"
        >
          <polygon points="5,0.8 9.2,5 5,9.2 0.8,5" fill="currentColor" />
        </svg>
      );
    case "overstock":
      return (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect x="1.5" y="1.5" width="7" height="7" fill="currentColor" />
        </svg>
      );
    case "normal":
      return (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className="shrink-0"
        >
          <circle
            cx="5"
            cy="5"
            r="3.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      );
  }
}

interface FlagMarkProps {
  flag: RiskFlag;
  label?: string;
  neutralText?: boolean;
  className?: string;
}

function FlagMark({
  flag,
  label,
  neutralText = false,
  className,
}: FlagMarkProps) {
  const meta = FLAG_META[flag];
  return (
    <span
      data-slot="flag-mark"
      data-flag={flag}
      className={cn(
        "inline-flex items-center gap-1.5 text-[length:var(--text-compact)] font-medium whitespace-nowrap",
        neutralText ? "text-ink" : meta.colorClass,
        className
      )}
    >
      <span className={cn("inline-flex shrink-0", meta.colorClass)}>
        <FlagShape flag={flag} />
      </span>
      <span>{label ?? meta.defaultLabel}</span>
    </span>
  );
}

export { FlagMark, type RiskFlag, type FlagMarkProps };
