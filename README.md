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

Copy `.env.example` to `.env` at the repository root and adjust values if needed:

```bash
cp .env.example .env
```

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
npm run start:dev
```

> **Development-only Seed Credentials:** `npx prisma db seed` creates 4 local test users (`admin@freshinventory.local`, `manager@freshinventory.local`, `purchasing@freshinventory.local`, `purchasing2@freshinventory.local`) with the **development-only** password `Admin@12345`. Never use this password in production.

```bash
cd apps/web && npm run dev
```

### 3. Full Stack in Docker (`db` + `ml` + `api` + `web`)

Build and run the entire stack in Docker:

```bash
docker compose --profile full up --build -d
```

> **Note:** Do **not** run `api` or `web` on the host at the same time as `docker compose --profile full up`, because ports `3000` and `3001` will clash. Stop the containers with `docker compose --profile full down` before switching back to host dev mode.
