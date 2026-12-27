"use client";

import * as React from "react";
import { RefreshCw, SlidersHorizontal, Download } from "lucide-react";
import { AppShell, type AppNavItem } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/shared/page-header";
import { FlagMark, type RiskFlag } from "@/components/shared/flag-mark";
import {
  StatusText,
  type RecommendationStatus,
} from "@/components/shared/status-text";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorNotice } from "@/components/shared/error-notice";
import { NumberCell } from "@/components/shared/number-cell";
import { StockGauge } from "@/components/shared/stock-gauge";
import {
  ForecastChart,
  type ForecastChartPoint,
} from "@/components/shared/forecast-chart";
import { Button } from "@/components/ui/button";
import {
  Input,
  Field,
  FieldLabel,
  FieldHint,
  FieldError,
} from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetBody,
  SheetFooter,
} from "@/components/ui/sheet";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

const APP_NAV_ITEMS: AppNavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/products", label: "Products" },
  { href: "/inventory", label: "Inventory" },
  { href: "/forecasts", label: "Forecasts" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/purchase-orders", label: "Purchase orders" },
];

const STORE_OPTIONS: Record<string, string> = {
  "store-01": "Store 01 Quito Centro",
  "store-02": "Store 02 Guayaquil Norte",
  "store-03": "Store 03 Cuenca Sur",
};

interface ColorTokenRow {
  token: string;
  swatchClass: string;
  hex: string;
  role: string;
  contrast: string;
}

const COLOR_TOKENS: ColorTokenRow[] = [
  {
    token: "--page",
    swatchClass: "bg-page",
    hex: "#F4F7F6",
    role: "Application canvas background",
    contrast: "12.95:1 with ink",
  },
  {
    token: "--paper",
    swatchClass: "bg-paper",
    hex: "#FFFFFF",
    role: "Tables, sidebar, top bar, floating panels",
    contrast: "13.96:1 with ink",
  },
  {
    token: "--ink",
    swatchClass: "bg-ink",
    hex: "#14312B",
    role: "Primary text and historical demand line",
    contrast: "13.96:1 on paper",
  },
  {
    token: "--muted",
    swatchClass: "bg-muted",
    hex: "#5B6F69",
    role: "Secondary text, axis ticks, normal flag",
    contrast: "5.35:1 on paper",
  },
  {
    token: "--line",
    swatchClass: "bg-line",
    hex: "#D8E0DD",
    role: "Hairline dividers, table rules, horizontal grid",
    contrast: "1.34:1 structural",
  },
  {
    token: "--kale",
    swatchClass: "bg-kale",
    hex: "#1F6B4F",
    role: "Primary actions, focus ring, in-stock bar, expected demand",
    contrast: "6.41:1 with paper",
  },
  {
    token: "--kale-soft",
    swatchClass: "bg-kale-soft",
    hex: "#E9F0ED",
    role: "Selected table row, suggested order fill, likely range band",
    contrast: "12.07:1 with ink",
  },
  {
    token: "--flag-stockout",
    swatchClass: "bg-stockout",
    hex: "#C23B3B",
    role: "Stockout risk flag and Reject action",
    contrast: "5.27:1 on paper",
  },
  {
    token: "--flag-expiry",
    swatchClass: "bg-expiry",
    hex: "#A16A1B",
    role: "Expiry risk flag (adjusted from #B7791F for AA)",
    contrast: "4.57:1 on paper",
  },
  {
    token: "--flag-overstock",
    swatchClass: "bg-overstock",
    hex: "#3D6FA8",
    role: "Overstock flag",
    contrast: "5.20:1 on paper",
  },
];

interface SampleRecommendationRow {
  id: string;
  sku: string;
  productName: string;
  storeName: string;
  family: string;
  inStock: number;
  onOrder: number;
  demandP10: number | null;
  demandP50: number | null;
  demandP90: number | null;
  suggestedOrder: number;
  orderUpTo: number | null;
  flag: RiskFlag;
  status: RecommendationStatus;
  explanation: string;
  batchSummary: string;
}

const SAMPLE_RECOMMENDATIONS: SampleRecommendationRow[] = [
  {
    id: "rec-01",
    sku: "104521",
    productName: "Organic baby spinach 200 g",
    storeName: "Store 01 Quito Centro",
    family: "Produce",
    inStock: 12,
    onOrder: 0,
    demandP10: 22,
    demandP50: 31,
    demandP90: 41,
    suggestedOrder: 24,
    orderUpTo: 36,
    flag: "stockout",
    status: "pending",
    explanation:
      "Expected demand over the next 2 days: 31 (likely range 22 to 41). In stock 12, on order 0.",
    batchSummary: "Batch DEMO-418: 12 units expiring 21 Jul 2017 (3 days left).",
  },
  {
    id: "rec-02",
    sku: "108843",
    productName: "Whole milk 1 L carton",
    storeName: "Store 01 Quito Centro",
    family: "Dairy",
    inStock: 0,
    onOrder: 0,
    demandP10: 14,
    demandP50: 20,
    demandP90: 27,
    suggestedOrder: 24,
    orderUpTo: 24,
    flag: "stockout",
    status: "pending",
    explanation:
      "Expected demand over the next 2 days: 20 (P10-P90: 14-27). In stock 0, on order 0.",
    batchSummary: "No active batches on shelf.",
  },
  {
    id: "rec-03",
    sku: "112094",
    productName: "Hass avocados 4-pack",
    storeName: "Store 02 Guayaquil Norte",
    family: "Produce",
    inStock: 3.7,
    onOrder: 0,
    demandP10: 0.1,
    demandP50: 3.5,
    demandP90: 11.0,
    suggestedOrder: 0,
    orderUpTo: 4,
    flag: "normal",
    status: "approved",
    explanation:
      "Expected demand over the next 2 days: 3.5 (P10-P90: 0.1-11.0). In stock 3.7, on order 0.",
    batchSummary: "Batch DEMO-209: 3.7 units expiring 22 Jul 2017 (4 days left).",
  },
  {
    id: "rec-04",
    sku: "119302",
    productName: "Plain Greek yogurt 500 g",
    storeName: "Store 01 Quito Centro",
    family: "Dairy",
    inStock: 28,
    onOrder: 0,
    demandP10: 11,
    demandP50: 16,
    demandP90: 21,
    suggestedOrder: 0,
    orderUpTo: 20,
    flag: "expiry",
    status: "pending",
    explanation:
      "Expected demand over the next 3 days: 16 (P10-P90: 11-21). In stock 28 with 14 expiring within 2 days.",
    batchSummary: "Batch DEMO-112: 14 units expiring 19 Jul 2017 (1 day left).",
  },
  {
    id: "rec-05",
    sku: "124710",
    productName: "Sourdough country loaf 600 g",
    storeName: "Store 03 Cuenca Sur",
    family: "Bread and bakery",
    inStock: 6,
    onOrder: 0,
    demandP10: 12,
    demandP50: 12,
    demandP90: 12,
    suggestedOrder: 6,
    orderUpTo: 12,
    flag: "stockout",
    status: "pending",
    explanation:
      "Expected demand over the next 1 day: 12 (P10-P90: 12-12). In stock 6, order multiple 6.",
    batchSummary: "Batch DEMO-510: 6 units expiring 19 Jul 2017 (1 day left).",
  },
  {
    id: "rec-06",
    sku: "130445",
    productName: "Roma tomatoes 1 kg",
    storeName: "Store 02 Guayaquil Norte",
    family: "Produce",
    inStock: 42,
    onOrder: 12,
    demandP10: 16,
    demandP50: 21,
    demandP90: 28,
    suggestedOrder: 0,
    orderUpTo: 26,
    flag: "overstock",
    status: "rejected",
    explanation:
      "Expected demand over the next 2 days: 21 (P10-P90: 16-28). In stock 42, on order 12.",
    batchSummary: "Batch DEMO-304: 42 units expiring 23 Jul 2017 (5 days left).",
  },
  {
    id: "rec-07",
    sku: "136880",
    productName: "Atlantic salmon fillet 300 g",
    storeName: "Store 01 Quito Centro",
    family: "Seafood",
    inStock: 5,
    onOrder: 0,
    demandP10: 8,
    demandP50: 12,
    demandP90: 17,
    suggestedOrder: 10,
    orderUpTo: 15,
    flag: "stockout",
    status: "pending",
    explanation:
      "Expected demand over the next 2 days: 12 (P10-P90: 8-17). In stock 5, on order 0.",
    batchSummary: "Batch DEMO-611: 5 units expiring 20 Jul 2017 (2 days left).",
  },
  {
    id: "rec-08",
    sku: "141220",
    productName: "Free-range brown eggs 12-pack",
    storeName: "Store 04 Ambato Centro",
    family: "Eggs",
    inStock: 19,
    onOrder: 0,
    demandP10: 14,
    demandP50: 19,
    demandP90: 25,
    suggestedOrder: 6,
    orderUpTo: 25,
    flag: "normal",
    status: "approved",
    explanation:
      "Expected demand over the next 3 days: 19 (P10-P90: 14-25). In stock 19, on order 0.",
    batchSummary: "Batch DEMO-702: 19 units expiring 28 Jul 2017 (10 days left).",
  },
  {
    id: "rec-09",
    sku: "148905",
    productName: "Cavendish bananas 1 kg",
    storeName: "Store 02 Guayaquil Norte",
    family: "Produce",
    inStock: 1420,
    onOrder: 0,
    demandP10: 3100,
    demandP50: 3850,
    demandP90: 4600,
    suggestedOrder: 2850,
    orderUpTo: 4270,
    flag: "stockout",
    status: "pending",
    explanation:
      "Expected demand over the next 3 days: 3,850 (P10-P90: 3,100-4,600). In stock 1,420, on order 0.",
    batchSummary: "Batch DEMO-812: 1,420 kg expiring 22 Jul 2017 (4 days left).",
  },
  {
    id: "rec-10",
    sku: "152310",
    productName: "Fresh mozzarella ball 250 g",
    storeName: "Store 03 Cuenca Sur",
    family: "Deli",
    inStock: 9,
    onOrder: 0,
    demandP10: 5,
    demandP50: 8,
    demandP90: 12,
    suggestedOrder: 0,
    orderUpTo: 10,
    flag: "normal",
    status: "pending",
    explanation:
      "Expected demand over the next 2 days: 8 (P10-P90: 5-12). In stock 9, on order 0.",
    batchSummary: "Batch DEMO-901: 9 units expiring 24 Jul 2017 (6 days left).",
  },
  {
    id: "rec-11",
    sku: "159044",
    productName: "Strawberries punnet 400 g",
    storeName: "Store 05 Manta Costa",
    family: "Produce",
    inStock: 15,
    onOrder: 0,
    demandP10: 6,
    demandP50: 9,
    demandP90: 13,
    suggestedOrder: 0,
    orderUpTo: 11,
    flag: "expiry",
    status: "pending",
    explanation:
      "Expected demand over the next 2 days: 9 (P10-P90: 6-13). In stock 15 with 10 expiring within 2 days.",
    batchSummary: "Batch DEMO-955: 10 units expiring 20 Jul 2017 (2 days left).",
  },
  {
    id: "rec-12",
    sku: "163801",
    productName: "Artisan brioche buns 4-pack",
    storeName: "Store 04 Ambato Centro",
    family: "Bread and bakery",
    inStock: 4,
    onOrder: 0,
    demandP10: null,
    demandP50: null,
    demandP90: null,
    suggestedOrder: 0,
    orderUpTo: null,
    flag: "normal",
    status: "pending",
    explanation:
      "No forecast available for this item. Run a forecast or review recent sales history before ordering.",
    batchSummary: "Batch DEMO-991: 4 units expiring 20 Jul 2017 (2 days left).",
  },
];

const SAMPLE_CHART_DATA: ForecastChartPoint[] = [
  { dateLabel: "05 Jul", actual: 14 },
  { dateLabel: "06 Jul", actual: 16 },
  { dateLabel: "07 Jul", actual: 19 },
  { dateLabel: "08 Jul", actual: 22 },
  { dateLabel: "09 Jul", actual: 18 },
  { dateLabel: "10 Jul", actual: 13 },
  { dateLabel: "11 Jul", actual: 15 },
  { dateLabel: "12 Jul", actual: 17 },
  { dateLabel: "13 Jul", actual: 15 },
  { dateLabel: "14 Jul", actual: 20 },
  { dateLabel: "15 Jul", actual: 24 },
  { dateLabel: "16 Jul", actual: 19 },
  { dateLabel: "17 Jul", actual: 14 },
  { dateLabel: "18 Jul", actual: 16, p50: 16, band: [16, 16] },
  { dateLabel: "19 Jul", p50: 15, band: [10, 20] },
  { dateLabel: "20 Jul", p50: 16, band: [12, 21] },
  { dateLabel: "21 Jul", p50: 19, band: [14, 25] },
  { dateLabel: "22 Jul", p50: 22, band: [16, 29] },
  { dateLabel: "23 Jul", p50: 18, band: [13, 24] },
  { dateLabel: "24 Jul", p50: 14, band: [9, 19] },
  { dateLabel: "25 Jul", p50: 15, band: [10, 21] },
];

function ShowcaseContent() {
  const { add } = useToast();
  const [selectedId, setSelectedId] = React.useState<string>("rec-01");
  const [sheetOpen, setSheetOpen] = React.useState<boolean>(false);
  const [storeFilter, setStoreFilter] = React.useState<string>("store-01");
  const [comboItem, setComboItem] = React.useState<string>("123347");
  const [onlyPending, setOnlyPending] = React.useState<boolean>(true);
  const [orderQty, setOrderQty] = React.useState<string>("24");
  const [qtyError, setQtyError] = React.useState<string>("");

  const selectedRow =
    SAMPLE_RECOMMENDATIONS.find((row) => row.id === selectedId) ??
    SAMPLE_RECOMMENDATIONS[0];

  function handleQtyChange(next: string) {
    setOrderQty(next);
    const parsed = Number(next);
    if (next.trim() === "" || Number.isNaN(parsed) || parsed < 0) {
      setQtyError("Enter a non-negative whole number.");
    } else {
      setQtyError("");
    }
  }

  return (
    <AppShell navItems={APP_NAV_ITEMS} activeHref="/recommendations">
      <div className="max-w-[1120px] space-y-10 pb-12">
        <PageHeader
          title="Design system"
          description="Color tokens, typography, shared components, and StockGauge reference for Fresh Inventory."
          actions={
            <>
              <Button variant="secondary" size="default">
                <Download className="size-4" strokeWidth={1.5} />
                Export CSV
              </Button>
              <Button
                variant="primary"
                size="default"
                onClick={() =>
                  add({
                    title: "Forecast run started",
                    description:
                      "Generating P10, P50, and P90 demand quantiles for 18 Jul 2017.",
                  })
                }
              >
                <RefreshCw className="size-4" strokeWidth={1.5} />
                Run forecast
              </Button>
            </>
          }
        />

        {/* 1. Color palette */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">Color palette</h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              All colors are defined as CSS variables in globals.css. No pure black, gradients, or hardcoded hex values are used in components.
            </p>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Token</TableHead>
                <TableHead>Sample</TableHead>
                <TableHead>Value</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>WCAG contrast</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {COLOR_TOKENS.map((item) => (
                <TableRow key={item.token}>
                  <TableCell className="font-medium text-ink">
                    {item.token}
                  </TableCell>
                  <TableCell>
                    <span
                      aria-hidden="true"
                      className={`inline-block h-5 w-10 rounded-[var(--radius-control)] border border-line ${item.swatchClass}`}
                    />
                  </TableCell>
                  <TableCell className="num-tabular text-[length:var(--text-compact)] text-muted">
                    {item.hex}
                  </TableCell>
                  <TableCell className="text-[length:var(--text-compact)] text-ink">
                    {item.role}
                  </TableCell>
                  <TableCell className="text-[length:var(--text-compact)] text-muted">
                    {item.contrast}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>

        {/* 2. Typography */}
        <section className="space-y-4 border-t border-line pt-8">
          <div>
            <h2 className="text-lg font-semibold text-ink">Typography</h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              Public Sans Variable is self-hosted for all prose, headings, and tabular data. Hierarchy relies on size and weight without colored accent words.
            </p>
          </div>
          <div className="border border-line bg-paper p-6">
            <div className="space-y-4 border-b border-line pb-5">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4">
                <span className="text-[28px] leading-tight font-semibold tracking-tight text-ink">
                  Replenishment review
                </span>
                <span className="num-tabular text-xs text-muted">
                  28px semibold
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4">
                <span className="text-lg font-semibold text-ink">
                  Section heading for daily store operations
                </span>
                <span className="num-tabular text-xs text-muted">
                  20px semibold
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4">
                <span className="text-base font-semibold text-ink">
                  Organic baby spinach 200 g
                </span>
                <span className="num-tabular text-xs text-muted">
                  16px semibold
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4">
                <p className="max-w-[70ch] text-sm text-ink">
                  Body copy at 14px is constrained to 70ch so reviewers can scan multi-sentence demand explanations quickly without losing line tracking.
                </p>
                <span className="num-tabular text-xs text-muted">
                  14px regular
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4">
                <span className="text-[length:var(--text-compact)] text-muted">
                  Compact metadata, table headers, and inline helper text
                </span>
                <span className="num-tabular text-xs text-muted">
                  13px regular
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4">
                <span className="text-xs text-muted">
                  Chart axis ticks, tooltips, and micro captions
                </span>
                <span className="num-tabular text-xs text-muted">
                  12px regular
                </span>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-start justify-between gap-6">
              <div>
                <p className="text-[length:var(--text-compact)] font-medium text-ink">
                  Tabular numeral alignment
                </p>
                <p className="mt-1 max-w-[70ch] text-[length:var(--text-compact)] text-muted">
                  Narrow and wide digits occupy identical horizontal width when aligned right.
                </p>
              </div>
              <div className="num-tabular w-36 border border-line bg-page px-3 py-2 text-right text-sm text-ink">
                <div>111.1</div>
                <div>888.8</div>
                <div>1,240.5</div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Buttons and form controls */}
        <section className="space-y-4 border-t border-line pt-8">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              Buttons and controls
            </h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              Controls use 4px corner radius, 32px minimum target height, and a 2px kale focus ring offset by 2px.
            </p>
          </div>

          <div className="space-y-6 border border-line bg-paper p-6">
            <div className="space-y-3">
              <p className="text-[length:var(--text-compact)] font-medium text-muted">
                Button variants and states
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  onClick={() =>
                    add({
                      title: "Approved",
                      description:
                        "Suggested order for Organic baby spinach 200 g approved.",
                    })
                  }
                >
                  Approve
                </Button>
                <Button variant="secondary">Change quantity</Button>
                <Button variant="quiet">
                  <SlidersHorizontal className="size-4" strokeWidth={1.5} />
                  Reset filters
                </Button>
                <Dialog>
                  <DialogTrigger
                    render={<Button variant="reject">Reject</Button>}
                  />
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Reject recommendation</DialogTitle>
                      <DialogDescription>
                        Confirm rejection for Organic baby spinach 200 g at Store 01 Quito Centro. A reason is required for audit logs.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose
                        render={<Button variant="secondary">Cancel</Button>}
                      />
                      <DialogClose
                        render={
                          <Button
                            variant="reject"
                            onClick={() =>
                              add({
                                title: "Rejected",
                                description:
                                  "Recommendation marked as rejected.",
                                type: "error",
                              })
                            }
                          >
                            Reject
                          </Button>
                        }
                      />
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                <Button variant="primary" disabled>
                  Approve (disabled)
                </Button>
                <Button variant="secondary" disabled>
                  Change quantity (disabled)
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <span className="text-[length:var(--text-compact)] text-muted">
                  Interactive states (primary):
                </span>
                <Button variant="primary" size="sm">
                  Default
                </Button>
                <Button variant="primary" size="sm" className="bg-kale-hover">
                  Hover
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  className="outline-2 outline-kale outline-offset-2"
                >
                  Focus
                </Button>
                <Button variant="primary" size="sm" disabled>
                  Disabled
                </Button>
              </div>
            </div>

            <div className="grid gap-6 border-t border-line pt-5 md:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="design-qty">Order quantity</FieldLabel>
                <Input
                  id="design-qty"
                  value={orderQty}
                  onChange={(e) => handleQtyChange(e.target.value)}
                  aria-invalid={qtyError ? "true" : undefined}
                />
                {qtyError ? (
                  <FieldError>{qtyError}</FieldError>
                ) : (
                  <FieldHint>Rounded to supplier order multiple of 6.</FieldHint>
                )}
              </Field>

              <Field>
                <FieldLabel htmlFor="design-qty-error">
                  Invalid input state
                </FieldLabel>
                <Input
                  id="design-qty-error"
                  defaultValue="-4"
                  aria-invalid="true"
                />
                <FieldError>
                  Order quantity must be 0 or greater.
                </FieldError>
              </Field>

              <Field>
                <FieldLabel>Store filter</FieldLabel>
                <Select
                  value={storeFilter}
                  onValueChange={(v) => {
                    if (v) setStoreFilter(v);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>
                      {(value: string) => STORE_OPTIONS[value] ?? value}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="store-01">
                      Store 01 Quito Centro
                    </SelectItem>
                    <SelectItem value="store-02">
                      Store 02 Guayaquil Norte
                    </SelectItem>
                    <SelectItem value="store-03">
                      Store 03 Cuenca Sur
                    </SelectItem>
                  </SelectContent>
                </Select>
                <FieldHint>Floating menu uses 8px radius.</FieldHint>
              </Field>

              <Field>
                <FieldLabel htmlFor="design-item-combobox">
                  Item combobox
                </FieldLabel>
                <Combobox
                  id="design-item-combobox"
                  value={comboItem}
                  onValueChange={setComboItem}
                  options={[
                    {
                      value: "123347",
                      label: "Dairy item 123347",
                      searchText: "DAIRY 123347",
                    },
                    {
                      value: "103665",
                      label: "Bread and bakery item 103665",
                      searchText: "BREAD/BAKERY 103665",
                    },
                    {
                      value: "208384",
                      label: "Eggs item 208384",
                      searchText: "EGGS 208384",
                    },
                  ]}
                />
                <FieldHint>Type SKU or name to filter and select.</FieldHint>
              </Field>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
                <Checkbox
                  checked={onlyPending}
                  onCheckedChange={(checked) => setOnlyPending(Boolean(checked))}
                />
                <span>Show pending recommendations only</span>
              </label>

              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    add({
                      title: "Approved",
                      description: "24 units queued for purchase order.",
                    })
                  }
                >
                  Show confirmation toast
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    add({
                      title: "Could not save approval",
                      description:
                        "Another manager updated this row. Refresh to load the latest state.",
                      type: "error",
                    })
                  }
                >
                  Show error toast
                </Button>
              </div>
            </div>

            <div className="border-t border-line pt-5">
              <Tabs defaultValue="all">
                <TabsList>
                  <TabsTrigger value="all">All items</TabsTrigger>
                  <TabsTrigger value="risk">At risk</TabsTrigger>
                  <TabsTrigger value="reviewed">Reviewed</TabsTrigger>
                </TabsList>
                <TabsContent value="all">
                  <p className="text-[length:var(--text-compact)] text-muted">
                    Showing all 12 replenishment rows across 5 stores.
                  </p>
                </TabsContent>
                <TabsContent value="risk">
                  <p className="text-[length:var(--text-compact)] text-muted">
                    Showing 7 items with stockout or expiry risk flags.
                  </p>
                </TabsContent>
                <TabsContent value="reviewed">
                  <p className="text-[length:var(--text-compact)] text-muted">
                    Showing 3 items already approved or rejected today.
                  </p>
                </TabsContent>
              </Tabs>
            </div>
          </div>
        </section>

        {/* 4. Risk flags & status text */}
        <section className="space-y-4 border-t border-line pt-8">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              Risk flags and decision statuses
            </h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              Every risk flag pairs a distinct geometric shape with color and text. Decision statuses use plain typography instead of multi-colored pills.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-6 border border-line bg-paper px-6 py-4">
            <div className="flex flex-wrap items-center gap-6">
              <FlagMark flag="stockout" />
              <FlagMark flag="expiry" />
              <FlagMark flag="overstock" />
              <FlagMark flag="normal" />
            </div>
            <div className="flex flex-wrap items-center gap-6 border-l border-line pl-6">
              <StatusText status="pending" />
              <StatusText status="approved" />
              <StatusText status="ordered" />
              <StatusText status="partially_received" />
              <StatusText status="received" />
              <StatusText status="cancelled" />
              <StatusText status="rejected" />
              <StatusText status="active" />
              <StatusText status="inactive" />
              <StatusText status="locked" />
            </div>
          </div>
        </section>

        {/* 5. Replenishment table & StockGauge */}
        <section className="space-y-4 border-t border-line pt-8">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              Replenishment table and StockGauge
            </h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              12 sample rows with sticky header, 44px row height, right-aligned tabular numbers, and StockGauge edge cases. Click a row to select it.
            </p>
          </div>

          <div className="max-h-[680px] overflow-x-auto overflow-y-auto border border-line bg-paper">
            <table className="w-full border-collapse rounded-none text-left text-sm text-ink">
              <thead className="bg-paper">
                <tr>
                  <th className="sticky top-0 z-10 h-10 min-w-[168px] border-b border-line bg-paper px-2.5 text-left align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Item
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-left align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Risk
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-right align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    In stock
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-right align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    On order
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-right align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Expected
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-left align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Stock vs demand
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-right align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Suggested
                  </th>
                  <th className="sticky top-0 z-10 h-10 border-b border-line bg-paper px-2.5 text-left align-middle text-[length:var(--text-compact)] font-medium text-muted whitespace-nowrap">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-paper">
                {SAMPLE_RECOMMENDATIONS.map((row) => {
                  const isSelected = row.id === selectedRow.id;
                  return (
                    <TableRow
                      key={row.id}
                      selected={isSelected}
                      onClick={() => setSelectedId(row.id)}
                      className="cursor-pointer"
                    >
                      <TableCell className="min-w-[168px] px-2.5">
                        <div className="font-medium text-ink">
                          {row.productName}
                        </div>
                        <div className="num-tabular text-xs text-muted">
                          SKU {row.sku}
                        </div>
                      </TableCell>
                      <TableCell className="px-2.5">
                        <FlagMark flag={row.flag} />
                      </TableCell>
                      <TableCell className="px-2.5">
                        <NumberCell value={row.inStock} />
                      </TableCell>
                      <TableCell className="px-2.5">
                        <NumberCell value={row.onOrder} />
                      </TableCell>
                      <TableCell className="px-2.5">
                        <NumberCell value={row.demandP50} />
                      </TableCell>
                      <TableCell className="px-2.5">
                        <StockGauge
                          inStock={row.inStock}
                          suggestedOrder={row.suggestedOrder}
                          demandP10={row.demandP10}
                          demandP50={row.demandP50}
                          demandP90={row.demandP90}
                          orderUpTo={row.orderUpTo}
                        />
                      </TableCell>
                      <TableCell className="px-2.5 font-semibold">
                        <NumberCell value={row.suggestedOrder} />
                      </TableCell>
                      <TableCell className="px-2.5">
                        <StatusText status={row.status} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 6. Large StockGauge & detail panel preview */}
        <section className="space-y-4 border-t border-line pt-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-ink">
                Detail panel and large StockGauge
              </h2>
              <p className="mt-1 max-w-[70ch] text-sm text-muted">
                Selected row preview with direct inline labels. Click Open detail panel to inspect the right-side Sheet.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setSheetOpen(true)}
            >
              Open detail panel
            </Button>
          </div>

          <div className="border border-line bg-paper p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-4">
              <div>
                <h3 className="text-base font-semibold text-ink">
                  {selectedRow.productName}
                </h3>
                <p className="mt-0.5 text-[length:var(--text-compact)] text-muted">
                  {selectedRow.storeName}, SKU {selectedRow.sku}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <FlagMark flag={selectedRow.flag} />
                <StatusText status={selectedRow.status} />
              </div>
            </div>
            <div className="py-5">
              <StockGauge
                variant="large"
                inStock={selectedRow.inStock}
                suggestedOrder={selectedRow.suggestedOrder}
                demandP10={selectedRow.demandP10}
                demandP50={selectedRow.demandP50}
                demandP90={selectedRow.demandP90}
                orderUpTo={selectedRow.orderUpTo}
              />
            </div>
            <p className="max-w-[70ch] border-t border-line pt-4 text-sm text-ink">
              {selectedRow.explanation}
            </p>
          </div>

          <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>{selectedRow.productName}</SheetTitle>
                <SheetDescription>
                  {selectedRow.storeName}, SKU {selectedRow.sku}
                </SheetDescription>
              </SheetHeader>
              <SheetBody className="space-y-6">
                <div className="flex items-center justify-between border-b border-line pb-3">
                  <FlagMark flag={selectedRow.flag} />
                  <StatusText status={selectedRow.status} />
                </div>

                <StockGauge
                  variant="large"
                  inStock={selectedRow.inStock}
                  suggestedOrder={selectedRow.suggestedOrder}
                  demandP10={selectedRow.demandP10}
                  demandP50={selectedRow.demandP50}
                  demandP90={selectedRow.demandP90}
                  orderUpTo={selectedRow.orderUpTo}
                />

                <div className="space-y-2 border-t border-line pt-4">
                  <h4 className="text-[length:var(--text-compact)] font-medium text-muted">
                    Replenishment summary
                  </h4>
                  <p className="max-w-[70ch] text-sm text-ink">
                    {selectedRow.explanation}
                  </p>
                  <p className="max-w-[70ch] text-[length:var(--text-compact)] text-muted">
                    {selectedRow.batchSummary}
                  </p>
                </div>
              </SheetBody>
              <SheetFooter>
                <Button
                  variant="reject"
                  onClick={() => {
                    setSheetOpen(false);
                    add({
                      title: "Rejected",
                      description: `${selectedRow.productName} marked as rejected.`,
                      type: "error",
                    });
                  }}
                >
                  Reject
                </Button>
                <Button variant="secondary" onClick={() => setSheetOpen(false)}>
                  Change quantity
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setSheetOpen(false);
                    add({
                      title: "Approved",
                      description: `${selectedRow.productName} approved for ordering.`,
                    });
                  }}
                >
                  Approve
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </section>

        {/* 7. Forecast chart */}
        <section className="space-y-4 border-t border-line pt-8">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              Demand forecast chart
            </h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              Recharts theme using ink for historical sales, kale for expected demand, kale-soft for the likely range interval, and a vertical dashed business date marker.
            </p>
          </div>
          <ForecastChart
            title="Organic baby spinach 200 g, Store 01 Quito Centro"
            data={SAMPLE_CHART_DATA}
            businessDateLabel="18 Jul"
          />
        </section>

        {/* 8. Empty, error, and loading states */}
        <section className="space-y-4 border-t border-line pt-8">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              Empty, error, and loading states
            </h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted">
              Empty states point to the next action. Errors state what happened and how to resolve it.
            </p>
          </div>

          <div className="space-y-4">
            <ErrorNotice
              title="Forecast service timed out"
              detail="The ML service did not respond within 30 seconds. Check that the ml container is running, then run forecast again."
              action={
                <Button variant="secondary" size="sm">
                  Run forecast
                </Button>
              }
            />

            <EmptyState
              title="No pending recommendations for Store 03 Cuenca Sur"
              guidance="All items for 18 Jul 2017 have been reviewed, or no forecast has run yet for this store. Run a new forecast to generate fresh suggestions."
              action={
                <Button variant="primary" size="sm">
                  Run forecast
                </Button>
              }
            />

            <div className="border border-line bg-paper p-4">
              <p className="mb-3 text-[length:var(--text-compact)] font-medium text-muted">
                Table loading skeleton
              </p>
              <div className="space-y-3">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-3/4" />
              </div>
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}

export function DesignShowcase() {
  return (
    <ToastProvider>
      <TooltipProvider>
        <ShowcaseContent />
      </TooltipProvider>
    </ToastProvider>
  );
}
