import * as React from "react";
import { cn } from "@/lib/utils";

function Input({
  className,
  type = "text",
  ...props
}: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 min-h-8 w-full rounded-[var(--radius-control)] border border-line bg-paper px-3 py-1.5 text-sm text-ink placeholder:text-muted transition-colors outline-none focus-visible:border-kale focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:bg-page disabled:opacity-60 aria-[invalid=true]:border-stockout",
        className
      )}
      {...props}
    />
  );
}

function Field({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field"
      className={cn("flex flex-col gap-1.5", className)}
      {...props}
    />
  );
}

function FieldLabel({
  className,
  ...props
}: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="field-label"
      className={cn("text-[length:var(--text-compact)] font-medium text-ink", className)}
      {...props}
    />
  );
}

function FieldHint({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="field-hint"
      className={cn("text-xs text-muted", className)}
      {...props}
    />
  );
}

function FieldError({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="field-error"
      role="alert"
      className={cn("text-xs font-medium text-stockout", className)}
      {...props}
    />
  );
}

export { Input, Field, FieldLabel, FieldHint, FieldError };
