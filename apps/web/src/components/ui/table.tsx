import * as React from "react";
import { cn } from "@/lib/utils";

function Table({
  className,
  ...props
}: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto rounded-none border border-line bg-paper"
    >
      <table
        data-slot="table"
        className={cn(
          "w-full border-collapse rounded-none text-left text-sm text-ink",
          className
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({
  className,
  ...props
}: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("bg-paper", className)}
      {...props}
    />
  );
}

function TableBody({
  className,
  ...props
}: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("divide-y divide-line bg-paper", className)}
      {...props}
    />
  );
}

function TableRow({
  className,
  selected = false,
  ...props
}: React.ComponentProps<"tr"> & { selected?: boolean }) {
  return (
    <tr
      data-slot="table-row"
      data-selected={selected ? "true" : undefined}
      className={cn(
        "group h-[var(--table-row-height)] transition-colors hover:bg-row-hover data-[selected=true]:bg-kale-soft data-[selected=true]:hover:bg-kale-soft data-[selected=true]:[&>td:first-child]:shadow-[inset_3px_0_0_0_var(--kale)]",
        className
      )}
      {...props}
    />
  );
}

function TableHead({
  className,
  ...props
}: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "sticky top-0 z-10 h-10 border-b border-line bg-paper px-3 text-left align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap",
        className
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  ...props
}: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn("px-3 py-2 align-middle text-sm text-ink", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
};
