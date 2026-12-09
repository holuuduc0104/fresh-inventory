import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-transparent text-sm font-medium whitespace-nowrap transition-colors select-none outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: "bg-kale text-paper hover:bg-kale-hover",
        secondary: "border-line bg-paper text-ink hover:bg-row-hover",
        quiet: "bg-transparent text-ink hover:bg-row-hover",
        /** Outline variant for Reject actions. */
        reject:
          "border-stockout-border bg-paper text-stockout hover:border-stockout hover:bg-stockout-soft",
        /** Reserved exclusively for irreversible actions such as delete (currently unused). */
        destructive: "bg-stockout text-paper hover:bg-stockout-hover",
      },
      size: {
        default: "h-9 min-h-8 px-3.5",
        sm: "h-8 min-h-8 px-3 text-[length:var(--text-compact)]",
        icon: "size-8 min-h-8 min-w-8",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  }
);

function Button({
  className,
  variant = "primary",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
