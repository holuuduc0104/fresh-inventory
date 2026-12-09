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
- **Stores**: `GET /stores`, `GET /stores/:id` (All); `POST /stores`, `PATCH /stores/:id`, `DELETE /stores/:id` (soft-delete `is_active=false`, A)
- **Products**: `GET /products` (paginated, filter `q` / `family`), `GET /products/:id` (with `default_parameters`) (All); `POST /products`, `PATCH /products/:id`, `DELETE /products/:id` (soft-delete `is_active=false`, A)
- **Product Parameters**: `GET /product-parameters` (paginated, filter `product_id` / `store_id`), `GET /product-parameters/effective?product_id=&store_id=` (All); `POST /product-parameters`, `PATCH /product-parameters/:id` (A)
- **Users**: `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password` (A only; admin cannot demote or deactivate self)
- **Goods Receipts & Inventory**: `POST /goods-receipts` (single or transactional multi-line `items`, P & A; M gets `403`); `GET /inventory/batches` (All, sorted `expiry_date ASC`, filter `store_id` / `product_id` / `expiring_within_days` / `include_empty`); `GET /inventory/stock` (All)
- **System Business Date**: `GET /system/business-date` (All); `PATCH /system/business-date` (A only, validated against `sales_history` min/max range)
- **Forecast Runs & Demand**: `POST /forecast-runs` (A & M; P gets `403`; `409` if already running; `502` on ML error/timeout); `GET /forecast-runs`, `GET /forecast-runs/:id` (All); `GET /forecasts` (All, default latest succeeded `run_id`, filter `store_id` / `product_id`); `GET /sales-history` (All, filter `store_id` / `product_id` / `from` / `to`, max 400 days)
- **Recommendations**: `GET /recommendations` (All, paginated, filter `run_id` / `store_id` / `product_id` / `family` / `status` / `risk_flag` / `q`, sort `sort_by` / `sort_dir`, includes `coverDemandP10`/`P50`/`P90`), `GET /recommendations/:id` (All, includes `explanation`, `coverDemandP10`/`P50`/`P90` + related P10/P50/P90 forecasts), `POST /recommendations/bulk-approve` (A & M, up to 200 `ids` in one transaction returning `{ approved, skipped }`), `PATCH /recommendations/:id/approve`, `PATCH /recommendations/:id/reject` (required `reason`), `PATCH /recommendations/:id/edit` (int `quantity >= 0` + required `reason`, preserves `recommended_qty`, keeps `pending` status) — A & M only (P gets `403`; `409` if not `pending` or `"run superseded"`)
- **Dashboard**: `GET /dashboard/summary` (All, returns `business_date`, `latest_run`, `running_run`, `recommendations` aggregates by status/risk_flag/family plus pending-only `pending_by_risk_flag`, `pending_units_by_family`, and `pending_flagged_by_family`, and `stock` totals)

### Effective Parameter & Stock Rules

- **Effective Parameters (`getEffectiveParameters(productId, storeId)`)**: checks store override `(product_id, store_id)` first (`source: "store"`), otherwise falls back to product default `(product_id, store_id = null)` (`source: "default"`).
- **Goods Receipt Expiry**: if `expiry_date` is omitted, it is computed as `received_date + effective.shelf_life_days` (`expiry_source: "default_shelf_life"`); otherwise `expiry_source: "provided"`. Requires `expiry_date > received_date`.
- **Stock Aggregation (`GET /inventory/stock`)**: sums `quantity_on_hand > 0` per `(store_id, product_id)` at `business_date` (`system_settings.business_date`, default `2017-07-18`) into `usable_quantity` (`expiry_date >= business_date`), `expiring_soon_quantity` (`business_date <= expiry_date <= business_date + 2d`), and `expired_on_shelf_quantity` (`expiry_date < business_date`, excluded from `usable_quantity`).

### Forecast Serving, Business Date & Demo Stock

- **Business Date**: stored in `system_settings` (`business_date`, default `2017-07-18`). Forecasting at origin `T` uses only sales history `<= T` to predict `T+1..T+7`.
- **ML Serving (`ml/src/serving/`)**: FastAPI service (`docker compose up -d ml` on port `8000`) loads pre-trained LightGBM quantile models (`ml/artifacts/models/`, read-only) **without retraining**, reads `sales_history` & `store_daily_context` from MySQL, reuses `build_panel()` + `build_daily_origin_features()`, and applies Policy C2 (`rho=0.3`, `z_delta=-0.25`) via `recommend_order()`.
- **Demo Stock (`npm run seed:demo-stock`)**: idempotent script (tagged with `batch_code` prefix `DEMO-`) creating initial batches at `business_date` using `avg7 * (lead_time_days + 1)` by default, or `avg7 * N` when `-- --cover-days N` is passed (`expiry_date = business_date + shelf_life_days`).
- **Web Core (`apps/web`)**: Next.js 16.5 app using `docs/DESIGN.md` tokens/components (`StockGauge`, `ForecastChart`, `AppShell`), server-only `API_URL`, `httpOnly` cookie session (`/api/session`), API proxy (`/api/proxy/[...path]`), and `src/proxy.ts` route guard. Implemented pages: `/login`, `/dashboard`, `/forecasts`, `/recommendations`.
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