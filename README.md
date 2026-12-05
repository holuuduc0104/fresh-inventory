# Fresh-Grocery Inventory Management with ML Demand Forecasting & Replenishment Recommendation

Graduation project for managing perishable fresh-grocery inventory using quantile demand forecasting (LightGBM) and a newsvendor-based replenishment policy.

## Tech Stack

- **Web (`apps/web`)**: Next.js
- **API (`apps/api`)**: NestJS
- **ML (`ml`)**: Python, LightGBM, FastAPI
- **Database**: MySQL (no Redis)
- **Dataset**: Corporación Favorita (Kaggle), filtered to 5 stores × 100 perishable items × 12 months

## Repository Structure

- `apps/web/` — Next.js frontend
- `apps/api/` — NestJS backend API
- `ml/` — ML pipeline, simulation, and FastAPI inference service
- `docs/` — Project context, SQL scripts, diagrams, and report materials

## How to Run

> Placeholder — setup and run instructions will be added as each service is scaffolded.

### 1. Environment Setup

```bash
cp .env.example .env
```

### 2. Database (MySQL)

_To be added._

### 3. ML Service (`ml/`)

_To be added._

### 4. Backend API (`apps/api/`)

_To be added._

### 5. Web Frontend (`apps/web/`)

_To be added._
