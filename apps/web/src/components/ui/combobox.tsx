"use client";

import * as React from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
  searchText?: string;
}

export function filterComboboxOptions(
  options: ComboboxOption[],
  query: string
): ComboboxOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return options;
  return options.filter(
    (opt) =>
      opt.label.toLowerCase().includes(q) ||
      (opt.searchText ? opt.searchText.toLowerCase().includes(q) : false)
  );
}

interface ComboboxProps {
  id?: string;
  options: ComboboxOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function Combobox({
  id,
  options,
  value,
  onValueChange,
  placeholder = "Type to search",
  emptyText = "No matching item",
  disabled = false,
  ariaLabel,
  className,
}: ComboboxProps) {
  const selectedOption = React.useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [highlightedIndex, setHighlightedIndex] = React.useState(0);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listboxId = React.useId();

  const filtered = React.useMemo(
    () => filterComboboxOptions(options, open ? query : ""),
    [options, open, query]
  );

  React.useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, []);

  function openList(clearQuery: boolean) {
    if (disabled) return;
    setOpen(true);
    if (clearQuery) {
      setQuery("");
    }
    setHighlightedIndex(0);
  }

  function selectOption(opt: ComboboxOption) {
    onValueChange(opt.value);
    setOpen(false);
    setQuery("");
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      openList(false);
      return;
    }
    if (!open) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filtered.length === 0 ? 0 : (prev + 1) % filtered.length
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        filtered.length === 0
          ? 0
          : (prev - 1 + filtered.length) % filtered.length
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[highlightedIndex];
      if (target) {
        selectOption(target);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  }

  const displayValue = open ? query : selectedOption?.label ?? "";

  return (
    <div ref={containerRef} className={cn("relative w-full", className)}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          disabled={disabled}
          value={displayValue}
          placeholder={selectedOption ? selectedOption.label : placeholder}
          onFocus={() => openList(true)}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
            setHighlightedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="h-9 min-h-8 w-full rounded-[var(--radius-control)] border border-line bg-paper py-1.5 pr-9 pl-3 text-sm text-ink placeholder:text-muted transition-colors outline-none focus-visible:border-kale focus-visible:outline-2 focus-visible:outline-kale focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:bg-page disabled:opacity-60"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle options"
          disabled={disabled}
          onClick={() => {
            if (open) {
              setOpen(false);
              setQuery("");
            } else {
              inputRef.current?.focus();
              openList(true);
            }
          }}
          className="absolute right-1 inline-flex size-7 items-center justify-center rounded-[var(--radius-control)] text-muted hover:text-ink disabled:pointer-events-none"
        >
          <ChevronDown className="size-4" strokeWidth={1.5} />
        </button>
      </div>

      {open ? (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-[var(--radius-surface)] border border-line bg-paper p-1 text-ink shadow-[var(--shadow-floating)]"
        >
          {filtered.length === 0 ? (
            <div className="px-2.5 py-2 text-sm text-muted">{emptyText}</div>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(opt);
                  }}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  className={cn(
                    "flex min-h-8 w-full items-center justify-between gap-2 rounded-[var(--radius-control)] px-2.5 py-1.5 text-left text-sm transition-colors",
                    isSelected
                      ? "bg-kale-soft font-medium text-ink"
                      : isHighlighted
                        ? "bg-row-hover text-ink"
                        : "text-ink hover:bg-row-hover"
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected ? (
                    <Check
                      className="size-4 shrink-0 text-kale"
                      strokeWidth={1.5}
                    />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
