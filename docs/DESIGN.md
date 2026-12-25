# Fresh Inventory Web Design System

Design system for `apps/web`, built before feature pages so inventory and purchasing staff can scan dense replenishment tables quickly and make confident decisions.

## Color Tokens

Defined as CSS custom properties in [`apps/web/src/app/globals.css`](file:///d:/Projects/DoAnTotNghiep/fresh-inventory/apps/web/src/app/globals.css) and mapped to Tailwind v4 `@theme inline`.

| Token | Final value | Role | WCAG contrast |
|---|---|---|---|
| `--page` | `#F4F7F6` | Application canvas background | 12.95:1 with `--ink` |
| `--paper` | `#FFFFFF` | Tables, sidebar, top bar, floating surfaces | 13.96:1 with `--ink` |
| `--ink` | `#14312B` | Primary text and historical demand line | 13.96:1 on `--paper` |
| `--muted` | `#5B6F69` | Secondary text, axis ticks, normal risk flag | 5.35:1 on `--paper`, 4.97:1 on `--page` |
| `--line` | `#D8E0DD` | Hairline borders, table rules, horizontal grid | 1.34:1 structural |
| `--kale` | `#1F6B4F` | Primary actions, focus ring, in-stock bar, P50 line | 6.41:1 with `--paper` |
| `--kale-hover` | `#185740` | Primary button hover state | 8.48:1 with `--paper` |
| `--kale-soft` | `#E9F0ED` | Selected row background, suggested order fill, P10-P90 band | 12.07:1 with `--ink`, 4.63:1 with `--muted` |
| `--row-hover` | `#F7FAF9` | Table row and quiet button hover | — |
| `--flag-stockout` | `#C23B3B` | Stockout risk flag and Reject outline text | 5.27:1 on `--paper` |
| `--flag-stockout-soft` | `#FDF3F3` | Hover fill for Reject outline action | 4.84:1 with `--flag-stockout` |
| `--flag-stockout-border` | `#E5B2B2` | Border for Reject outline action | — |
| `--flag-expiry` | `#A16A1B` | Expiry risk flag (adjusted from `#B7791F` [3.64:1] to pass 4.5:1 AA text contrast) | 4.57:1 on `--paper` |
| `--flag-overstock` | `#3D6FA8` | Overstock risk flag | 5.20:1 on `--paper` |
| `--flag-normal` | `var(--muted)` | Normal risk state | 5.35:1 on `--paper` |

## Typography, Shape, Spacing, Elevation, and Motion

- **Font family**: Self-hosted `@fontsource-variable/public-sans` (`Public Sans Variable`, `--font-app`), verified for OpenType `tabular-nums` (`tnum`) and unslashed `0`. Replaced `@fontsource-variable/atkinson-hyperlegible-next` because its font binary (`GSUB`: `ccmp`, `frac`, `locl`, `pnum`, `tnum`) has no OpenType feature for an unslashed zero. No external font CDN requests at runtime.
- **Type scale**: `12px` (`--text-xs`), `13px` (`--text-compact`), `14px` (`--text-sm`, body), `16px` (`--text-base`), `20px` (`--text-lg`), `28px` (`--text-xl`).
- **Reading measure & alignment**: Long prose is capped at `70ch` (`--measure-prose`). Table numbers are always right-aligned with `.num-tabular`.
- **Corner radii**:
  - `0px` (`--radius-none`): Data tables
  - `4px` (`--radius-control`): Buttons, inputs, selects, checkboxes
  - `8px` (`--radius-surface`): Right detail panel (`Sheet`), `Dialog`, `Select` popup, `Toast`
- **Spacing & layout metrics**: `4/8/12/16/20/24/32/40px` scale; `232px` left sidebar (`--sidebar-width`), `56px` top bar (`--topbar-height`), `44px` default table row (`--table-row-height`; exception: `52px` on the `/recommendations` table to keep the two-line `Product` cell uniform and fit all primary columns from `1024px` without horizontal scroll), `32px` minimum interactive target (`--hit-target-min`).
- **Elevation**: No shadows on static surfaces; one floating shadow token (`--shadow-floating`, tinted with `--ink`) reserved for `Sheet`, `Dialog`, `SelectContent`, `Tooltip`, and `Toast`.
- **Focus & motion**: `2px solid var(--kale)` focus ring offset by `2px`. Reactive motion only (`160ms` panel slide-in, toast, loading skeleton); all motion is disabled under `prefers-reduced-motion: reduce`.
- **Icons**: `lucide-react` at `16px` (`size-4`), `strokeWidth={1.5}`, used only where meaningful.

## Component Inventory

- **UI primitives (`apps/web/src/components/ui/`)**: `Button` (`primary`, `secondary`, `quiet`, `reject` outline for reversible Reject actions, and `destructive` reserved strictly for irreversible actions such as deletion — currently unused), `Input` (`Field`, `FieldLabel`, `FieldHint`, `FieldError`), `Select`, `Combobox`, `Checkbox`, `Table` (`TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`), `Dialog`, `Sheet`, `ToastProvider` (`useToast`, positioned 24px from bottom-right viewport edges), `Tooltip`, `Skeleton`, `Tabs`.
- **Shared domain components (`apps/web/src/components/shared/`)**:
  - `PageHeader`: Title, single-line description (`text-wrap: pretty` to prevent orphan trailing words), action slot, hairline bottom divider.
  - `FlagMark`: Geometric shape + text (`Stockout` triangle, `Expiry` diamond, `Overstock` square, `Normal` hollow circle); supports `neutralText` to color only the shape while keeping label text in `--ink`.
  - `StatusText`: Plain typography (`Pending`, `Approved`, `Ordered`, `Partly received`, `Received`, `Cancelled`, `Rejected`, `Active`, `Inactive`, `Locked`) without pill badges.
  - `EmptyState`: Guidance on what to do next and a single action button.
  - `ErrorNotice`: Explains what happened and how to resolve it (`role="alert"`).
  - `NumberCell`: Right-aligned tabular numbers with at most 1 decimal place by default, or fixed decimal precision via `fixedDecimals` (`1` for stock/demand, `0` for integer order quantities).
  - Display formatters (`apps/web/src/lib/format.ts`): `familyLabel(family)` maps raw family codes to sentence-case display labels (`EGGS` -> `Eggs`, `BREAD/BAKERY` -> `Bread and bakery`, etc.) while preserving raw values for API filters; `productLabel(product)` formats `<FAMILY> <SKU>` names as `<Family> item <SKU>` without repeating a redundant SKU subtitle; `productTableParts(product)` splits `<FAMILY> <SKU>` into `{ title: "Item <SKU>", subtitle: "<Family>" }` for the two-line Recommendations cell; `storeLabel(store)` formats `"Store 3 (Quito)"` without repeating `(3)`; `storeShortLabel(store)` strips the parenthetical city for compact table cells (`"Store 3"`).
  - `StockGauge` (`stock-gauge.tsx`, `stock-gauge-math.ts`): Inline SVG showing `inStock` (solid kale), `suggestedOrder` (kale-soft + kale border + diagonal hatch), `P10-P90` whisker, `P50` dot, and `orderUpTo` tick on a per-row auto-scaled axis (`10%` headroom). Available in `compact` (180×20 default, or `responsiveCompact` 140×20 below `1280px` and 180×20 at `1280px+`) and `large` variants.
  - `ForecastChart` (`forecast-chart.tsx`, `lib/chart-theme.ts`): Recharts theme using straight linear segments (`type="linear"`) for historical sales (`ink`), `P50` (`kale`), `P10-P90` band (`kale-soft`), vertical dashed `Business date` marker, direct series labels, and token-styled tooltip.
- **Application shell (`apps/web/src/components/layout/app-shell.tsx`)**: `AppShell` with `232px` left sidebar (active item marked by a `3px` `kale` left bar and `kale-soft` background) and `56px` top bar displaying `"Business date: 18 Jul 2017"`.

## Writing and Microcopy Rules

- Use **sentence case** everywhere.
- Use domain terms users recognize: `"Suggested order"` instead of `"Recommended qty"`, `"In stock"` instead of `"Usable stock"`.
- Match button labels to outcomes (`"Approve"`, `"Change quantity"`, `"Reject"`, `"Run forecast"`) and use the same verb in confirmation toasts (`"Approved"`).
- Write specific error messages stating what failed and what to check next; write empty states pointing to the next action.

## Do Not

- Do not use pure black (`#000`, `#0B0B0B`, `#111`), gradients, cream/beige backgrounds, or terracotta colors.
- Do not use Inter, Geist, Roboto, or monospace fonts for data labels.
- Do not hardcode hex, `rgb()`, `oklch()`, or default Tailwind palette classes in components.
- Do not lay out content as uniform grids of rounded cards, or add shadows outside floating overlays.
- Do not use zebra striping in tables.
- Do not use uppercase labels, eyebrow text above headings, trailing `"→"` arrows, middot chains (`"A · B · C"`), emojis, or `"Label — description"` em-dash copy.
- Do not render multi-colored pill badges for statuses, or place decorative icons before every heading.
- Do not add mount animations or staggered fade-ups.

## Adding a New Component

1. Build on `@base-ui/react` primitives when interactive behavior or overlays are needed.
2. Style exclusively with semantic CSS tokens (`bg-paper`, `text-ink`, `border-line`, `kale`, etc.) — never hardcode colors.
3. Ensure `>= 32px` interactive hit targets and `2px` `kale` focus rings offset by `2px`.
4. Follow sentence-case copy rules and add a specimen to `/design` (`apps/web/src/app/design/design-showcase.tsx`).
5. Run `npm --prefix apps/web run check:contrast`, `npm --prefix apps/web run lint`, `npm --prefix apps/web run type-check`, `npm --prefix apps/web run test`, and `npm --prefix apps/web run build`.
