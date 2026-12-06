"""Daily FIFO perishable inventory simulator (lost sales, no backlog).

Simulation rules:
- Time steps are daily open days within [sim_start, sim_end] (store-closed days excluded).
- Initial stock at start of sim_start is one fresh batch equal to `init_stock_qty`,
  sellable through calendar day `sim_start + shelf_life_days - 1`. It is included in
  `total_received` so mass conservation holds:
      total_received == total_sold + total_expired + ending_stock
- At the start of day `d`, any orders scheduled to arrive on day `d` enter inventory as
  a fresh FIFO batch sellable through `d + shelf_life_days - 1`.
- Demand `unit_sales` (continuous) is served FIFO (oldest non-expired batch first).
  Unmet demand is lost (lost sales, no backlog) and incurs `shortage_cost` per unit.
- At the end of day `d`, any remaining units in batches with `expiry_day == d` expire
  and are counted as `waste`, incurring `waste_cost` per unit.
- Units still in stock at the end of `sim_end` are NOT counted as waste.
- At the end of day `d`, the policy decides `order_qty`. If `d + lead_time_days <= sim_end`,
  the order is placed and scheduled to arrive at the start of `d + lead_time_days`;
  orders that would arrive after `sim_end` are NOT placed.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np
import pandas as pd

from src.policy.newsvendor import Batch

PolicyFn = Callable[
    [int, pd.Timestamp, list[tuple[float, int]], float, float],
    float | tuple[float, float],
]


def simulate_series(
    dates: list[pd.Timestamp] | pd.DatetimeIndex,
    demands: np.ndarray | list[float],
    policy_fn: PolicyFn,
    lead_time_days: int,
    shelf_life_days: int,
    shortage_cost: float,
    waste_cost: float,
    init_stock_qty: float,
) -> dict[str, Any]:
    """Simulate daily FIFO perishable inventory for a single (store, item) series."""
    if len(dates) == 0:
        return {
            "total_received": 0.0,
            "total_demanded": 0.0,
            "total_sold": 0.0,
            "total_lost": 0.0,
            "total_expired": 0.0,
            "total_expired_on_shelf": 0.0,
            "total_expired_from_rounding": 0.0,
            "ending_stock": 0.0,
            "sum_eod_inventory": 0.0,
            "n_open_days": 0,
            "stockout_days": 0,
            "orders_placed_count": 0,
            "total_ordered_units": 0.0,
            "total_rounding_excess_ordered": 0.0,
            "shortage_cost_total": 0.0,
            "waste_cost_total": 0.0,
            "total_cost": 0.0,
        }

    ts_dates = [pd.Timestamp(d) for d in dates]
    sim_start = ts_dates[0]
    sim_end_idx = (ts_dates[-1] - sim_start).days
    lead = int(lead_time_days)
    shelf = max(int(shelf_life_days), 1)

    batches: list[Batch] = []
    total_received = 0.0
    if init_stock_qty > 0.0:
        batches.append(Batch(qty=float(init_stock_qty), expiry_day=shelf - 1))
        total_received += float(init_stock_qty)

    # Map arrival_day_idx -> (qty, rounding_excess)
    pipeline: dict[int, tuple[float, float]] = {}

    total_demanded = 0.0
    total_sold = 0.0
    total_lost = 0.0
    total_expired = 0.0
    total_expired_on_shelf = 0.0
    total_expired_from_rounding = 0.0
    sum_eod_inventory = 0.0
    stockout_days = 0
    orders_placed_count = 0
    total_ordered_units = 0.0
    total_rounding_excess_ordered = 0.0

    for date, demand_raw in zip(ts_dates, demands):
        day_idx = (date - sim_start).days
        demand = max(float(demand_raw), 0.0)

        # 1. Receive arriving orders at start of day_idx
        arriving_qty, arriving_excess = pipeline.pop(day_idx, (0.0, 0.0))
        if arriving_qty > 0.0:
            batches.append(
                Batch(
                    qty=arriving_qty,
                    expiry_day=day_idx + shelf - 1,
                    rounding_excess=arriving_excess,
                )
            )
            total_received += arriving_qty

        # 2. Serve demand FIFO
        remaining_demand = demand
        sold_today = 0.0
        for b in batches:
            if b.qty <= 0.0 or b.expiry_day < day_idx:
                continue
            if remaining_demand <= 0.0:
                break
            take = min(b.qty, remaining_demand)
            b.qty -= take
            sold_today += take
            remaining_demand -= take

        lost_today = remaining_demand
        if lost_today > 1e-9:
            stockout_days += 1

        total_demanded += demand
        total_sold += sold_today
        total_lost += lost_today

        # 3. Expire batches whose expiry_day == day_idx at end of day
        expired_today = 0.0
        exp_rounding_today = 0.0
        exp_shelf_today = 0.0
        surviving: list[Batch] = []
        for b in batches:
            if b.qty <= 1e-12:
                continue
            if b.expiry_day <= day_idx:
                expired_today += b.qty
                r_exp = min(b.qty, max(b.rounding_excess, 0.0))
                s_exp = b.qty - r_exp
                exp_rounding_today += r_exp
                exp_shelf_today += s_exp
            else:
                surviving.append(b)
        batches = surviving
        total_expired += expired_today
        total_expired_from_rounding += exp_rounding_today
        total_expired_on_shelf += exp_shelf_today

        physical_stock = sum(b.qty for b in batches)
        sum_eod_inventory += physical_stock

        # 4. Review & place order at end of day_idx (only if arrival <= sim_end_idx)
        arrival_idx = day_idx + lead
        if arrival_idx <= sim_end_idx:
            on_order = sum(q for q, _ in pipeline.values())
            batches_rem = [(b.qty, b.expiry_day - day_idx) for b in batches]
            pol_out = policy_fn(day_idx, date, batches_rem, physical_stock, on_order)
            if isinstance(pol_out, tuple):
                order_qty, rounding_excess = float(pol_out[0]), float(pol_out[1])
            else:
                order_qty, rounding_excess = float(pol_out), 0.0
            if order_qty > 0.0:
                prev_q, prev_ex = pipeline.get(arrival_idx, (0.0, 0.0))
                pipeline[arrival_idx] = (prev_q + order_qty, prev_ex + rounding_excess)
                orders_placed_count += 1
                total_ordered_units += order_qty
                total_rounding_excess_ordered += rounding_excess

    ending_stock = sum(b.qty for b in batches)
    assert abs(total_received - (total_sold + total_expired + ending_stock)) < 1e-4, (
        f"Conservation violated: recv={total_received}, sold={total_sold}, "
        f"exp={total_expired}, end={ending_stock}"
    )
    assert abs((total_expired_from_rounding + total_expired_on_shelf) - total_expired) < 1e-4, (
        "Waste split mismatch"
    )

    shortage_cost_total = float(shortage_cost) * total_lost
    waste_cost_total = float(waste_cost) * total_expired
    total_cost = shortage_cost_total + waste_cost_total
    return {
        "total_received": total_received,
        "total_demanded": total_demanded,
        "total_sold": total_sold,
        "total_lost": total_lost,
        "total_expired": total_expired,
        "total_expired_on_shelf": total_expired_on_shelf,
        "total_expired_from_rounding": total_expired_from_rounding,
        "ending_stock": ending_stock,
        "sum_eod_inventory": sum_eod_inventory,
        "n_open_days": len(ts_dates),
        "stockout_days": stockout_days,
        "orders_placed_count": orders_placed_count,
        "total_ordered_units": total_ordered_units,
        "total_rounding_excess_ordered": total_rounding_excess_ordered,
        "shortage_cost_total": shortage_cost_total,
        "waste_cost_total": waste_cost_total,
        "total_cost": total_cost,
    }


def aggregate_simulation_metrics(series_results_df: pd.DataFrame) -> pd.DataFrame:
    """Aggregate series-level simulation results overall and by family."""

    def _agg(sub: pd.DataFrame, scope: str) -> dict[str, Any]:
        recv = float(sub["total_received"].sum())
        dem = float(sub["total_demanded"].sum())
        sold = float(sub["total_sold"].sum())
        lost = float(sub["total_lost"].sum())
        exp = float(sub["total_expired"].sum())
        eod_sum = float(sub["sum_eod_inventory"].sum())
        n_days = int(sub["n_open_days"].sum())
        so_days = int(sub["stockout_days"].sum())
        cost = float(sub["total_cost"].sum())

        return {
            "scope": scope,
            "n_series": int(len(sub)),
            "fill_rate": round(sold / dem, 6) if dem > 0 else 1.0,
            "waste_rate": round(exp / recv, 6) if recv > 0 else 0.0,
            "avg_inventory_units": round(eod_sum / n_days, 4) if n_days > 0 else 0.0,
            "avg_inventory_days_of_cover": round(eod_sum / dem, 4) if dem > 0 else 0.0,
            "stockout_day_share": round(so_days / n_days, 6) if n_days > 0 else 0.0,
            "total_cost": round(cost, 2),
            "total_demanded": round(dem, 2),
            "total_sold": round(sold, 2),
            "total_lost": round(lost, 2),
            "total_expired": round(exp, 2),
            "total_received": round(recv, 2),
        }

    rows = [_agg(series_results_df, "OVERALL")]
    for fam, grp in series_results_df.groupby("family"):
        rows.append(_agg(grp, str(fam)))

    return pd.DataFrame(rows)
