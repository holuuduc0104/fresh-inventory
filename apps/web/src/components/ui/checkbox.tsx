"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

function Checkbox({
  className,
  ...props
}: CheckboxPrimitive.Root.Props) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "group inline-flex size-8 min-h-8 min-w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] outline-none focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50",
        className
      )}
      {...props}
    >
      <span className="flex size-4 items-center justify-center rounded-[var(--radius-control)] border border-line bg-paper transition-colors group-data-[checked]:border-kale group-data-[checked]:bg-kale group-data-[checked]:text-paper">
        <CheckboxPrimitive.Indicator className="flex items-center justify-center">
          <Check className="size-3.5" strokeWidth={2} />
        </CheckboxPrimitive.Indicator>
      </span>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
