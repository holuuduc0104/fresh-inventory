"""Replenishment policy implementations and validation z-tuning for simulation."""

from __future__ import annotations

import math
from statistics import NormalDist
from typing import Any

import numpy as np
import pandas as pd

from src.data.split import VAL_END, VAL_START
from src.policy.newsvendor import Z_90, compute_usable_stock, recommend_order
from src.simulation.simulator import PolicyFn, simulate_series

Z_GRID = [0.0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0]
_STD_NORMAL = NormalDist()


def compute_causal_rolling_stats(panel: pd.DataFrame) -> pd.DataFrame:
    """Compute strictly causal trailing avg7, std7, std28 on open days <= date."""
    df = panel[["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed", "family"]].copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["store_nbr", "item_nbr", "date"]).reset_index(drop=True)

    open_sales = df["unit_sales"].where(df["is_store_closed"] == 0).astype("float32")
    df["_open_sales"] = open_sales
    grp = df.groupby(["store_nbr", "item_nbr"])["_open_sales"]

    df["avg7"] = grp.rolling(7, min_periods=1).mean().reset_index(level=[0, 1], drop=True).fillna(0.0).astype("float32")
    df["std7"] = grp.rolling(7, min_periods=1).std().reset_index(level=[0, 1], drop=True).fillna(0.0).astype("float32")
    df["std28"] = grp.rolling(28, min_periods=1).std().reset_index(level=[0, 1], drop=True).fillna(0.0).astype("float32")
    return df.drop(columns=["_open_sales"])


def make_baseline_policy(
    stats_by_date: dict[pd.Timestamp, tuple[float, float]],
    lead_time_days: int,
    order_multiple: int,
    z: float,
    review_period: int = 1,
) -> PolicyFn:
    """Policy (A): order up to avg7 * (L+R) + z * std7 * sqrt(L+R), rounded up."""
    cover = float(lead_time_days + review_period)
    sqrt_cover = math.sqrt(cover)
    mult = max(int(order_multiple), 1)

    def _policy(
        day_idx: int,
        date: pd.Timestamp,
        batches_rem: list[tuple[float, int]],
        physical_stock: float,
        on_order: float,
    ) -> float:
        avg7, std7 = stats_by_date[date]
        order_up_to = max(avg7 * cover + z * std7 * sqrt_cover, 0.0)
        raw = order_up_to - physical_stock - on_order
        if raw <= 0.0:
            return 0.0
        return float(math.ceil(raw / mult) * mult)

    return _policy


def make_classical_newsvendor_policy(
    stats_by_date: dict[pd.Timestamp, tuple[float, float]],
    lead_time_days: int,
    shelf_life_days: int,
    shortage_cost: float,
    waste_cost: float,
    order_multiple: int,
    review_period: int = 1,
) -> PolicyFn:
    """Policy (B): classical Normal newsvendor (mean=avg7, std=std28, no ML)."""
    cover = int(lead_time_days) + int(review_period)
    sqrt_cover = math.sqrt(cover)
    cr = float(shortage_cost) / (float(shortage_cost) + float(waste_cost))
    z_cr = _STD_NORMAL.inv_cdf(min(max(cr, 1e-6), 1.0 - 1e-6))
    cap_days = min(int(shelf_life_days), 7)
    mult = max(int(order_multiple), 1)

    def _policy(
        day_idx: int,
        date: pd.Timestamp,
        batches_rem: list[tuple[float, int]],
        physical_stock: float,
        on_order: float,
    ) -> float:
        avg7, std28 = stats_by_date[date]
        mu_cover = avg7 * cover
        sigma_cover = std28 * sqrt_cover
        target_demand = max(mu_cover + z_cr * sigma_cover, 0.0)

        p50_arr = np.full(max(cover, cap_days, 1), avg7, dtype=np.float64)
        usable_stock, _ = compute_usable_stock(batches_rem, p50_arr)
        raw = target_demand - usable_stock - on_order

        p90_daily = max(avg7 + Z_90 * std28, 0.0)
        shelf_cap = p90_daily * cap_days
        capped = min(max(raw, 0.0), shelf_cap)
        if capped <= 0.0:
            return 0.0
        return float(math.ceil(capped / mult) * mult)

    return _policy


def make_proposed_newsvendor_policy(
    forecasts_by_origin: dict[pd.Timestamp, tuple[np.ndarray, np.ndarray, np.ndarray]],
    lead_time_days: int,
    shelf_life_days: int,
    shortage_cost: float,
    waste_cost: float,
    order_multiple: int,
    review_period: int = 1,
    rho: float = 0.3,
) -> PolicyFn:
    """Policy (C): LightGBM quantile newsvendor replenishment policy."""

    def _policy(
        day_idx: int,
        date: pd.Timestamp,
        batches_rem: list[tuple[float, int]],
        physical_stock: float,
        on_order: float,
    ) -> float:
        p10, p50, p90 = forecasts_by_origin[date]
        rec = recommend_order(
            p10=p10,
            p50=p50,
            p90=p90,
            batches_remaining_life=batches_rem,
            on_order=on_order,
            lead_time_days=lead_time_days,
            shelf_life_days=shelf_life_days,
            shortage_cost=shortage_cost,
            waste_cost=waste_cost,
            order_multiple=order_multiple,
            review_period=review_period,
            rho=rho,
        )
        return float(rec["recommended_qty"])

    return _policy


def _build_series_inputs(
    stats_panel: pd.DataFrame,
    sim_start: str,
    sim_end: str,
) -> dict[tuple[int, int], dict[str, Any]]:
    """Pre-index open simulation dates, demands, initial stock, and causal stats per series."""
    start_ts = pd.Timestamp(sim_start)
    end_ts = pd.Timestamp(sim_end)
    origin0_ts = start_ts - pd.Timedelta(days=1)

    # Initial avg7 at day before simulation start
    o0 = stats_panel[stats_panel["date"] == origin0_ts].set_index(["store_nbr", "item_nbr"])["avg7"]

    sim_open = stats_panel[
        (stats_panel["date"] >= start_ts)
        & (stats_panel["date"] <= end_ts)
        & (stats_panel["is_store_closed"] == 0)
    ].sort_values(["store_nbr", "item_nbr", "date"])

    series_data: dict[tuple[int, int], dict[str, Any]] = {}
    for (store_nbr, item_nbr), grp in sim_open.groupby(["store_nbr", "item_nbr"], sort=False):
        key = (int(store_nbr), int(item_nbr))
        init_avg7 = float(o0.get(key, grp["avg7"].iloc[0]))
        dates = grp["date"].tolist()
        demands = grp["unit_sales"].to_numpy(dtype=np.float64)
        avg7_arr = grp["avg7"].to_numpy(dtype=np.float64)
        std7_arr = grp["std7"].to_numpy(dtype=np.float64)
        std28_arr = grp["std28"].to_numpy(dtype=np.float64)
        series_data[key] = {
            "family": str(grp["family"].iloc[0]),
            "dates": dates,
            "demands": demands,
            "init_avg7": init_avg7,
            "stats_7": {d: (a, s) for d, a, s in zip(dates, avg7_arr, std7_arr)},
            "stats_28": {d: (a, s) for d, a, s in zip(dates, avg7_arr, std28_arr)},
        }
    return series_data


def tune_baseline_z(
    stats_panel: pd.DataFrame,
    family_params: dict[str, dict[str, Any]],
    val_start: str = VAL_START,
    val_end: str = VAL_END,
    z_grid: list[float] = Z_GRID,
) -> tuple[float, dict[float, float]]:
    """Tune baseline z on the validation window to minimize overall total cost."""
    val_series = _build_series_inputs(stats_panel, val_start, val_end)
    costs_by_z: dict[float, float] = {}

    for z in z_grid:
        total_cost = 0.0
        for data in val_series.values():
            fp = family_params[data["family"]]
            lead = int(fp["lead_time_days"])
            init_stock = data["init_avg7"] * (lead + 1)
            p_fn = make_baseline_policy(
                stats_by_date=data["stats_7"],
                lead_time_days=lead,
                order_multiple=int(fp["order_multiple"]),
                z=z,
            )
            res = simulate_series(
                dates=data["dates"],
                demands=data["demands"],
                policy_fn=p_fn,
                lead_time_days=lead,
                shelf_life_days=int(fp["shelf_life_days"]),
                shortage_cost=float(fp["shortage_cost"]),
                waste_cost=float(fp["waste_cost"]),
                init_stock_qty=init_stock,
            )
            total_cost += res["total_cost"]
        costs_by_z[float(z)] = round(total_cost, 2)

    best_z = min(costs_by_z, key=lambda k: costs_by_z[k])
    return best_z, costs_by_z
