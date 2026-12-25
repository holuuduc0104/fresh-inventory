# Project Context

## Goal

Build a graduation project for **Fresh-grocery inventory management with ML demand forecasting and replenishment recommendation**, helping reduce stockouts and spoilage/waste for perishable items.

## Tech Stack

- **Frontend (`apps/web`)**: Next.js
- **Backend (`apps/api`)**: NestJS
- **ML & Inference (`ml`)**: Python, LightGBM, FastAPI
- **Database**: MySQL (no Redis)
- **Dataset**: Corporación Favorita (Kaggle), filtered to **5 stores × 100 perishable items × 12 months**

## Roles & Actors

1. **Administrator**: Manages users, roles, store/item master data, and system configuration.
2. **Inventory Manager**: Monitors inventory health, reviews demand forecasts and replenishment recommendations, and approves or rejects recommendations.
3. **Purchasing Staff**: Creates and manages purchase orders from approved recommendations and records goods receipts (batches and expiry dates).
4. **Forecasting Job (Automated Actor)**: Scheduled/triggered job that runs demand forecasting and generates replenishment recommendations via the ML service.

## Main Flow

```text
Dashboard -> Forecast -> Recommendation -> Approve / Reject -> Purchase Order -> Goods Receipt
```

1. **Dashboard**: View stock levels, expiring batches, stockout/waste risks, and KPIs.
2. **Forecast**: Forecasting Job invokes the FastAPI ML service to generate item-store demand forecasts.
3. **Recommendation**: Policy module computes suggested order quantities for each store-item pair.
4. **Approve / Reject**: Inventory Manager reviews, adjusts if needed, and approves or rejects recommendations.
5. **Purchase Order**: Purchasing Staff converts approved recommendations into purchase orders.
6. **Goods Receipt**: Purchasing Staff receives deliveries into inventory batches with expiry dates.

## ML Approach

- **Baselines**: Seasonal-naive and moving-average baselines for comparison.
- **Forecasting Model**: LightGBM quantile regression predicting **P10 / P50 / P90** demand quantiles.
- **Replenishment Policy**: Newsvendor replenishment policy using forecasted demand distribution and cost/spoilage trade-offs.
- **Evaluation**: Backtest simulation with assumed operational parameters to compare baselines vs. LightGBM + newsvendor policy.

## Simulated Assumptions Note

The Corporación Favorita dataset provides historical unit sales and store/item metadata, **not** operational inventory records. Therefore, **inventory levels, batches, expiry dates (shelf life), supplier lead times, and unit/holding/stockout/spoilage costs are simulated assumptions** for both the backtest simulation and application workflows.

## Environment & Timeline Constraints

- **Local Development**: Windows machine with **8 GB RAM** (keep architecture, dataset subset, and dependencies lightweight; no Redis).
- **Project Timeline**: ~1 month build window; **final deployment planned for 4–8 January 2027**.

## Current ML Results (test window 2017-07-19..2017-08-15, 498 series)

| Model | WAPE | MASE | Pinball | P10-P90 coverage |
|---|---|---|---|---|
| Seasonal naive | 0.4288 | 0.9048 | - | - |
| Moving average 7d | 0.3822 | 0.7863 | - | - |
| LightGBM quantile | 0.3168 | 0.7465 | 1.1498 | 0.7674 |

Split: train <= 2017-06-20, validation 2017-06-21..2017-07-18, test 2017-07-19..2017-08-15.
Open issues: BREAD/BAKERY MASE is worse than the baselines; coverage is below the 0.80 target.

## Working Conventions

- Git: `master` (stable) + `develop` + `feature/*`; Conventional Commits; PR into `develop`. No pushing or merging by the agent.
- Never commit data files, `.env` or model artifacts.
- Prompts run in Orchestrator mode: phases run in order, each phase must pass its acceptance check, and the final numbers come from one clean run.
- Only one heavy job at a time (8 GB RAM).

## Timeline

Feature freeze 21/12; tests 21-22/12; user test (SUS) 22-24/12; report 25-27/12; send to supervisor 28/12; code and report done by 03/01/2027; deploy 04-08/01/2027.

## API Endpoints & Rules (Master Data & Inventory)

### Endpoints by Role (`A` = `admin`, `M` = `inventory_manager`, `P` = `purchasing_staff`, `All` = any authenticated user)

- **Auth**: `POST /auth/login` (public), `GET /auth/me` (All)
- **Health**: `GET /health` (public)
- **Stores**: `GET /stores` (supports `?include_inactive=true`), `GET /stores/:id` (All); `POST /stores`, `PATCH /stores/:id` (`409` if deactivating a store with open POs), `DELETE /stores/:id` (soft-delete `is_active=false`, A)
- **Products**: `GET /products` (paginated, filter `q` / `family` / `is_active`), `GET /products/:id` (with `default_parameters` and `store_overrides`) (All); `POST /products`, `PATCH /products/:id` (`409` if deactivating a product with open PO lines or pending recommendations), `DELETE /products/:id` (soft-delete `is_active=false`, A)
- **Product Parameters**: `GET /product-parameters` (paginated, filter `product_id` / `store_id`), `GET /product-parameters/effective?product_id=&store_id=` (All); `POST /product-parameters`, `PATCH /product-parameters/:id`, `DELETE /product-parameters/:id` (store overrides only, A)
- **Users**: `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password` (A only; 10-character minimum password; admin cannot demote/lock self or deactivate the last active admin; locked users cannot log in and existing JWTs fail `401` on next request)
- **Goods Receipts & Inventory**: `POST /goods-receipts` (single or transactional multi-line `items`, P & A; M gets `403`; supports `purchase_order_item_id` which validates store/product/status, rejects over-receipts with `400` and cancelled/received POs with `409`, increments `received_quantity`, and updates PO status to `partially_received`/`received`); `GET /inventory/batches` (All, sorted `expiry_date ASC`, filter `store_id` / `product_id` / `expiring_within_days` / `include_empty`, includes `purchase_order_id`, `po_number`, and `source`: PO code / `"Demo stock"` / `"Manual"`); `GET /inventory/stock` (All, filter `store_id` / `product_id` / `family` / `q`)
- **Purchase Orders**: `GET /purchase-orders/ready` (All, approved recommendations from latest succeeded run not yet attached to a PO, grouped by `(store_id, expected_delivery_date)` with `lead_time_days`, `recommendation_ids`, `recommended_qty`, `final_qty`, and `product.family`, skipping zero-qty lines); `POST /purchase-orders` (P & A, M gets `403`, `{ store_id, recommendation_ids }` max 200 in one transaction -> status `ordered`, `expected_delivery_date = business_date + lead_time_days` shared by all lines, `400` on cross-store, mixed delivery dates, or zero-qty, `409` on already attached or `"run superseded"`); `GET /purchase-orders` (All, paginated, filter `store_id` / `status` / `from` / `to`, includes `lines_count`, `units_ordered`, `units_received`, `expected_delivery_date`, `order_date`, `created_at`, `created_by`), `GET /purchase-orders/export` (All, UTF-8 BOM CSV with formula-injection protection; `purchasing_staff` scoped to own orders); `GET /purchase-orders/:id` (All, with `items` including `product.family`, `lead_time_days`, `shelf_life_days`, `default_expiry_date`, `ordered_quantity`, `received_quantity`, `remaining_quantity`, plus `receipts` history); `PATCH /purchase-orders/:id/cancel` (P & A, M gets `403`, `409` if any line received, detaches `recommendation_id` so recommendations can be re-ordered)
- **System Business Date & Close Day**: `GET /system/business-date` (All); `PATCH /system/business-date` (A only, validated against `sales_history` min/max range); `POST /system/close-day` (A & M, P gets `403`, `{ auto_receive_due?: boolean }`, locked via `FOR UPDATE NOWAIT`, advances `business_date` from `T` to `D = T + 1`, `409` if no sales data for `D`, forecast running, or concurrent close-day)
- **Daily Closings**: `GET /daily-closings` (All, paginated, filter `date_from` / `date_to` / `store_id` / `family`); `GET /daily-closings/summary` (All, aggregated `totals`, `by_date`, and `by_family` with `fill_rate` and `waste_rate`)
- **Forecast Runs & Demand**: `POST /forecast-runs` (A & M; P gets `403`; `409` if already running; `502` on ML error/timeout; computes real `on_order` from `ordered`/`partially_received` PO items); `GET /forecast-runs`, `GET /forecast-runs/:id` (All); `GET /forecasts` (All, default latest succeeded `run_id`, filter `store_id` / `product_id`); `GET /sales-history` (All, filter `store_id` / `product_id` / `from` / `to`, max 400 days)
- **Recommendations**: `GET /recommendations` (All, paginated, includes `purchase_order_id`, filter `run_id` / `store_id` / `product_id` / `family` / `status` / `risk_flag` / `q`, sort `sort_by` / `sort_dir`, includes `coverDemandP10`/`P50`/`P90`), `GET /recommendations/export` (A & M, P gets `403`, UTF-8 BOM CSV), `GET /recommendations/:id` (All, includes `purchase_order_id`, `explanation`, `coverDemandP10`/`P50`/`P90` + related P10/P50/P90 forecasts), `POST /recommendations/bulk-approve` (A & M, up to 200 `ids` in one transaction returning `{ approved, skipped }`), `PATCH /recommendations/:id/approve`, `PATCH /recommendations/:id/reject` (required `reason`), `PATCH /recommendations/:id/edit` (int `quantity >= 0` + required `reason`, preserves `recommended_qty`, keeps `pending` status) — A & M only (P gets `403`; `409` if not `pending` or `"run superseded"`)
- **Reports**: `GET /reports/daily-performance`, `GET /reports/forecast-accuracy` (closed days where `target_date < business_date`, latest succeeded forecast per `(product, store, target_date, horizon)`), `GET /reports/recommendation-decisions`, plus `/export` UTF-8 BOM CSV endpoints for each report (A & M only; P gets `403`)
- **Dashboard**: `GET /dashboard/summary` (All, returns `business_date`, `latest_run`, `running_run`, `recommendations` aggregates by status/risk_flag/family plus pending-only `pending_by_risk_flag`, `pending_units_by_family`, `pending_flagged_by_family`, `stock` totals, `last_closing`, `stale_forecast`, and `open_purchase_orders`)

### Effective Parameter & Stock Rules

- **Effective Parameters (`getEffectiveParameters(productId, storeId)`)**: checks store override `(product_id, store_id)` first (`source: "store"`), otherwise falls back to product default `(product_id, store_id = null)` (`source: "default"`).
- **Goods Receipt Expiry**: if `expiry_date` is omitted, it is computed as `received_date + effective.shelf_life_days` (`expiry_source: "default_shelf_life"`); otherwise `expiry_source: "provided"`. Requires `expiry_date > received_date`.
- **Stock Aggregation (`GET /inventory/stock`) & Single-Day / Expiry Convention**:
  - `expiry_date` is the **inclusive last sellable day**.
  - Manual `POST /goods-receipts` (and `seed:demo-stock`) on business date `T` are sellable starting `T + 1`, so default `expiry_date = T + shelf_life_days` (sellable `T + 1 .. T + shelf_life_days` = `shelf_life_days` days).
  - Auto-received PO lines in `POST /system/close-day` (`auto_receive_due=true`) at the start of `D = T + 1` are sellable starting `D`, so `expiry_date = D + shelf_life_days - 1` (sellable `D .. D + shelf_life_days - 1` = `shelf_life_days` days, matching ML `simulator.py`).
  - At business date `T`, **usable stock** is `expiry_date > T` and **expired on shelf** is `expiry_date <= T`. During `close-day` on `D = T + 1`, FIFO deducts from batches with `expiry_date >= D` (`expiry_date ASC, id ASC`), and at end of `D` any remaining units on batches with `expiry_date <= D` expire (`expired_units`, `quantity_on_hand = 0`, batch row preserved). Mass conservation (`opening + received - fulfilled - expired == closing`, tolerance `< 0.001`) is asserted before committing.
- **Purchase Orders, `on_order`, and Lead-Time Delivery Convention**:
  - No supplier entity exists: each PO belongs to a single `(store_id, expected_delivery_date)` group (split by store and lead time via `GET /purchase-orders/ready`).
  - Matches `ml/src/simulation/simulator.py`: an order placed at the end of `business_date` (`T`) with effective `lead_time_days = L` has `expected_delivery_date = T + L`, arrives at the start of day `T + L` (`auto_receive_due=true`), and is sellable starting on day `T + L`.
  - `on_order` for `(store_id, product_id)` = sum of `max(0, quantity - received_quantity)` across POs in status `ordered` or `partially_received`.
- **Daily Closings Metrics (`GET /daily-closings/summary`)**:
  - `fill_rate = total_fulfilled / total_sales` (`1` if `total_sales == 0`).
  - `waste_rate = total_expired / (opening_stock_at_window_start + total_received_in_window)` (`0` if denominator is `0`).
- **Demo Reset (`npm run demo:reset -- --yes`)**:
  - Guarded to `fresh_inventory` or `*_test` databases only; clears `daily_closings`, `inventory_batches`, `purchase_order_items`, `purchase_orders`, `replenishment_recommendations`, `demand_forecasts`, and `forecast_runs`, resets `business_date` to `2017-07-18`, and re-runs `seed:demo-stock` (supporting `--cover-days` and `--spread`).

### Forecast Serving, Business Date & Demo Stock

- **Business Date**: stored in `system_settings` (`business_date`, default `2017-07-18`). Forecasting at origin `T` uses only sales history `<= T` to predict `T+1..T+7`.
- **ML Serving (`ml/src/serving/`)**: FastAPI service (`docker compose up -d ml` on port `8000`) loads pre-trained LightGBM quantile models (`ml/artifacts/models/`, read-only) **without retraining**, reads `sales_history` & `store_daily_context` from MySQL, reuses `build_panel()` + `build_daily_origin_features()`, and applies Policy C2 (`rho=0.3`, `z_delta=-0.25`) via `recommend_order()`.
- **Demo Stock (`npm run seed:demo-stock`)**: idempotent script (tagged with `batch_code` prefix `DEMO-`) creating initial batches at `business_date` using `avg7 * (lead_time_days + 1)` by default, or `avg7 * N` when `-- --cover-days N` is passed (`expiry_date = business_date + shelf_life_days`).
- **Web App (`apps/web`)**: Next.js 16.5 app using `docs/DESIGN.md` tokens/components (`StockGauge`, `ForecastChart`, `AppShell`), server-only `API_URL`, `httpOnly` cookie session (`/api/session`), API proxy (`/api/proxy/[...path]`), and `src/proxy.ts` route guard. Closed-loop daily workflow: `Forecast -> Recommendations -> Ready to order -> Purchase orders -> Receive goods -> Inventory -> Close day -> Forecast`. Pages by role:
  - `/login` (public)
  - `/dashboard` (All view; A & M run forecast and close day; shows stale-forecast banner, `Yesterday` closing summary, and `Open orders` link)
  - `/forecasts` (All view)
  - `/recommendations` (All view; A & M approve/edit/reject/bulk-approve; approved items linked to PO display `Ordered` + PO link)
  - `/purchase-orders` & `/purchase-orders/[id]` (All view; A & P create single/bulk orders and cancel unreceived orders)
  - `/purchase-orders/[id]/receive` (A & P only; M sees access-restricted notice)
  - `/inventory` (All view, read-only stock table with batch detail sheet showing `PO-XXXXXX`, `Manual`, or `Demo stock` source)
  - `/reports` (A & M only; 3 tabs: `Daily performance`, `Forecast accuracy`, `Recommendation decisions` + CSV export)
  - `/admin/products`, `/admin/stores`, `/admin/users` (A only; master data, operational parameters, store/user status & password resets)
  - Manual testing guide (Vietnamese): [`docs/MANUAL_TEST_GUIDE.vi.md`](file:///d:/Projects/DoAnTotNghiep/fresh-inventory/docs/MANUAL_TEST_GUIDE.vi.md).
- **Migrations added**: `system_settings` table, `forecast_runs.skipped_count`, and `replenishment_recommendations.{decision_reason, edited_by, edited_at}`.
- **Scheduled Cron**: `@nestjs/schedule` job (`FORECAST_CRON`, `FORECAST_CRON_ENABLED=false` by default) reuses `ForecastsService.runForecast()` with `trigger_type = scheduled`.

## Simulation Results (test window, 498 series, 28 days)

| Metric | Baseline (A) | Proposed (C2) |
|---|---|---|
| Fill rate | 98.94% | 98.84% |
| Waste rate | 2.72% | 2.05% |
| Avg inventory (units) | 15.79 | 13.93 |
| Total cost | 13,291 | 11,324 (-14.8%) |

Proposed = LightGBM quantiles + newsvendor + service-level offset tuned on validation only.
Cheaper than the tuned baseline in 4 of 5 parameter scenarios (tied when shortage cost is doubled).
Known weak spot: low-volume BREAD/BAKERY items with order_multiple = 6.