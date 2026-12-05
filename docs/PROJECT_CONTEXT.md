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
