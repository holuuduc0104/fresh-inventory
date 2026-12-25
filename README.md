# Fresh-Grocery Inventory Management with ML Demand Forecasting & Replenishment Recommendation

Graduation project for managing perishable fresh-grocery inventory using quantile demand forecasting (LightGBM) and a newsvendor-based replenishment policy.

## Tech Stack

- **Web (`apps/web`)**: Next.js
- **API (`apps/api`)**: NestJS
- **ML (`ml`)**: Python, LightGBM, FastAPI
- **Database**: MySQL 8 (no Redis)
- **Dataset**: Corporación Favorita (Kaggle), filtered to 5 stores × 100 perishable items × 12 months

## Repository Structure

- `apps/web/` — Next.js frontend
- `apps/api/` — NestJS backend API
- `ml/` — ML pipeline, simulation, and FastAPI inference service
- `docs/` — Project context, SQL scripts, diagrams, and report materials

## How to Run

### 1. Environment Setup

Create the 3 local environment files from their templates (**never commit real `.env` or `.env.local` files**):

1. Root `.env` (for Docker Compose): `cp .env.example .env`
2. API `apps/api/.env` (for NestJS & Prisma on host): `cp apps/api/.env.example apps/api/.env` (password in `DATABASE_URL` must match `MYSQL_PASSWORD` in root `.env`; use alphanumeric characters only)
3. Web `apps/web/.env.local` (for Next.js on host): `cp apps/web/.env.example apps/web/.env.local`

### 2. Daily Development (`db` + `ml` in Docker, `api` + `web` on host)

Start MySQL (`3306`) and the ML FastAPI service (`8000`) in Docker:

```bash
docker compose up -d
```

Then run `api` (`3001`) and `web` (`3000`) on the host in separate terminals:

```bash
cd apps/api
npx prisma migrate deploy
npx prisma db seed
npm run import:sales
npm run seed:demo-stock -- --cover-days 1
npm run start:dev
```
> Use `npm run seed:demo-stock` without flags for the default `avg7 * (lead_time_days + 1)` initial stock rule, pass `-- --cover-days 1` for tighter initial stock, or pass `-- --spread` (combinable with `--cover-days`) to apply a deterministic seed-42 spread factor in `[0.4, 2.0)` across series.
> To reset operational tables (`forecast_runs`, `demand_forecasts`, `replenishment_recommendations`, `purchase_orders`, `daily_closings`, `inventory_batches`) and `business_date` back to `2017-07-18` (without touching master data or `sales_history`), run `npm run demo:reset -- --yes` (omit `--yes` for a dry run).
> To replay 3 consecutive days end-to-end against a running API + ML stack, run `npx tsx scripts/replay-3-days.ts` from `apps/api`.
> To run the full 28-day test-window replay and compare against ML simulation Policy C2, reset dev DB (`npm run demo:reset -- --yes`) and run `npx tsx scripts/replay-simulation.ts --days 28 --seed-mode default` from `apps/api` (writes `docs/replay/replay-28d.csv`).

> **Development-only Seed Credentials:** `npx prisma db seed` creates 4 local test users (`admin@freshinventory.local`, `manager@freshinventory.local`, `purchasing@freshinventory.local`, `purchasing2@freshinventory.local`) with the **development-only** password `Admin@12345`. Never use this password in production.

```bash
cd apps/web && npm run dev
```

To inspect the web design system locally in development mode, open [http://localhost:3000/design](http://localhost:3000/design) (intentionally omitted from navigation and returns HTTP 404 in production builds). See [docs/DESIGN.md](docs/DESIGN.md) for token and component rules.

#### Web Core App (`apps/web`)
- **Configuration**: set `API_URL=http://localhost:3001` in `apps/web/.env.local` (server-only; JWTs are never stored in `localStorage` or exposed to client JavaScript).
- **Authentication & Proxy**: `/login` posts to `/api/session`, which authenticates against NestJS `POST /auth/login` and stores the JWT in an `httpOnly`, `SameSite=Lax` cookie (`fi_session`). Browser requests call `/api/proxy/[...path]`, which attaches the bearer token server-side, and `src/proxy.ts` redirects unauthenticated requests to `/login`.
- **Pages by Role**:
  - `Dashboard` (`/dashboard`) — all roles view summary metrics, `Yesterday` closing summary, and open orders; `admin` and `inventory_manager` can run forecasts (`POST /forecast-runs`) and close the business day (`POST /system/close-day`).
  - `Forecasts` (`/forecasts`) — all roles inspect 60-day sales history, 7-day demand forecasts, operating parameters, and current suggestions using a single searchable `Item` combobox.
  - `Recommendations` (`/recommendations`) — all roles view suggestions and detail panels; `admin` and `inventory_manager` can approve, change quantity, reject, bulk-approve (`POST /recommendations/bulk-approve`), and export CSV (`GET /recommendations/export`). Approved suggestions attached to a PO display `Ordered` with a link to the order.
  - `Purchase orders` (`/purchase-orders`, `/purchase-orders/[id]`) — all roles view ready-to-order groups, order list, order details, and receipt history; `admin` and `purchasing_staff` can create single/bulk orders and cancel unreceived orders. All roles can export CSV (`GET /purchase-orders/export`; `purchasing_staff` exports only orders they created).
  - `Receive goods` (`/purchase-orders/[id]/receive`) — `admin` and `purchasing_staff` record partial or full goods receipts against open POs (with default shelf-life expiry dates); `inventory_manager` sees an access-restricted notice.
  - `Inventory` (`/inventory`) — all roles view sellable stock, items expiring within 2 days, expired stock on shelf, and batch source details (`PO-XXXXXX`, `Manual`, or `Demo stock`).
  - `Reports` (`/reports`) — `admin` and `inventory_manager` only (`purchasing_staff` is blocked); provides three tabs (`Daily performance`, `Forecast accuracy` on closed days, and `Recommendation decisions`) with store/date filters and UTF-8 BOM CSV exports (`GET /reports/*/export`).
  - `Admin` (`/admin/products`, `/admin/stores`, `/admin/users`) — `admin` only (`inventory_manager` and `purchasing_staff` are blocked); manages product active status and default/store-override parameters, store names/active status (blocking deactivation when open POs or pending recommendations exist with `409`), and user accounts, roles, locks (with immediate `401` token rejection), and password resets (minimum 10 characters).
- **Daily Operational Flow**: `Dashboard (Run forecast) -> Recommendations (Approve) -> Purchase orders (Ready -> Create order) -> Receive goods -> Inventory -> Dashboard (Close day) -> Run forecast`, with ongoing review in `Reports`.
- **Manual Test Guide (Vietnamese)**: See [docs/MANUAL_TEST_GUIDE.vi.md](docs/MANUAL_TEST_GUIDE.vi.md) for numbered test cases (`TC-01` to `TC-24`), verification queries, and demo reset instructions.

### 3. Full Stack in Docker (`db` + `ml` + `api` + `web`)

Build and run the entire stack in Docker:

```bash
docker compose --profile full up --build -d
```

> **Note:** Do **not** run `api` or `web` on the host at the same time as `docker compose --profile full up`, because ports `3000` and `3001` will clash. Stop the containers with `docker compose --profile full down` before switching back to host dev mode.

### 4. Xem database (Database Tools)

- **(a) Prisma Studio**:
  ```bash
  cd apps/api
  npx prisma studio
  ```
  Mở `http://localhost:5555`.
- **(b) phpMyAdmin (Docker profile `tools`)**:
  ```bash
  docker compose --profile tools up -d phpmyadmin
  ```
  Mở `http://localhost:8080` và đăng nhập bằng `MYSQL_USER` và `MYSQL_PASSWORD` trong `.env` gốc.
- **(c) DBeaver (hoặc MySQL client bất kỳ)**:
  Kết nối tới `localhost:3306` bằng `MYSQL_DATABASE`, `MYSQL_USER` và `MYSQL_PASSWORD` trong `.env` gốc.

### 5. Running Tests (API Isolated Test DB & ML Pytest)

E2E tests run against a dedicated `fresh_inventory_test` database (configured in `apps/api/.env.test`, copied from `apps/api/.env.test.example`):

```bash
cd apps/api
npm run test:db:prepare
npm test
npm run test:e2e
```

ML serving & pipeline tests (`ml/tests/`):

```bash
docker compose run --rm ml python -m pytest -v
```

### 6. ML Serving & Business Date

- Start MySQL and FastAPI ML service: `docker compose up -d db ml` (ML exposes `http://localhost:8000`, `GET /health`, `POST /forecast/run`, loading pre-trained models from `ml/artifacts/models` read-only without retraining).
- Default **business date** (`system_settings.business_date`) is `2017-07-18` (end of validation window). `npm run seed:demo-stock` seeds idempotent initial batches (`DEMO-...`) using `avg7 * (lead_time_days + 1)`.
- Scheduled forecast cron is disabled by default (`FORECAST_CRON_ENABLED=false` in `apps/api/.env`).

### 7. Troubleshooting

**"Forecasting service unavailable" while the `ml` container is healthy.** The container's health check runs inside Docker, so it can pass while the API on the host cannot reach the service. Find the root cause first: the API logs it (`MlClientService`), and `forecast_runs.error_message` stores the short code, for example `ENOTFOUND`, `ECONNREFUSED`, `ML_TIMEOUT` or `HTTP_500`.

- `ENOTFOUND ... ml`: the API used `http://ml:8000`, a name that only resolves inside Docker. Set `ML_SERVICE_URL=http://127.0.0.1:8000` in `apps/api/.env` and restart the API. `apps/api/.env` takes precedence over the root `.env`, which is for Docker Compose only.
- Other connection errors: check the service from the host, `curl.exe http://127.0.0.1:8000/health` (expect HTTP 200). If it fails, run `docker compose restart ml`. If it still fails, run `wsl --shutdown`, reopen Docker Desktop, then run `docker compose up -d`.
