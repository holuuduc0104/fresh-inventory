"""Newsvendor replenishment policy using ML quantile forecasts and FIFO expiry awareness.

Assumptions documented explicitly:
1. Daily demand over horizon d is approximated from quantile forecasts (p10_d, p50_d, p90_d)
   with mean mu_d = p50_d and std sigma_d = max((p90_d - p10_d) / (2 * 1.2816), 0).
2. Total demand over cover period C = lead_time_days + review_period is approximated as Normal
   with mean = sum(mu_d) and variance = sum(sigma_d^2) + 2 * rho * sum_{i < j}(sigma_i * sigma_j),
   where rho (default 0.3) captures positive day-to-day demand correlation.
3. Near the end of a fixed dataset window when fewer than max(C, min(shelf_life_days, 7))
   forecast days are available, remaining days are padded with the causal mean of the
   available forecast days from origin t.
4. Risk flag rules:
   - 'expiry': projected_expiring > 1e-6 (some current stock cannot be sold before expiry)
   - 'stockout': (usable_stock + on_order) < expected_cover_demand_mean
   - 'overstock': (usable_stock + on_order) > shelf_cap
   - 'normal': otherwise
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from statistics import NormalDist
from typing import Any

import numpy as np
import yaml

Z_90 = 1.2816
_STD_NORMAL = NormalDist()


@dataclass
class Batch:
    """Inventory batch tracked in FIFO order."""

    qty: float
    expiry_day: int
    rounding_excess: float = 0.0


def load_policy_config(config_path: Path = Path("configs/config.yaml")) -> dict[str, Any]:
    """Load replenishment parameters from YAML config."""
    return yaml.safe_load(config_path.read_text(encoding="utf-8"))


def _pad_forecasts(arr: np.ndarray, target_len: int) -> np.ndarray:
    """Pad a 1D forecast array to `target_len` using its causal mean if shorter."""
    a = np.asarray(arr, dtype=np.float64)
    if len(a) >= target_len:
        return a[:target_len]
    fill_val = float(np.mean(a)) if len(a) > 0 else 0.0
    pad = np.full(target_len - len(a), fill_val, dtype=np.float64)
    return np.concatenate([a, pad])


def compute_usable_stock(
    batches_remaining_life: list[tuple[float, int]],
    daily_p50: np.ndarray,
) -> tuple[float, float]:
    """Compute FIFO usable stock and projected expiring units.

    Args:
        batches_remaining_life: List of (qty, remaining_life_days) where
            remaining_life_days >= 1 is the number of future open days from t+1
            through expiry.
        daily_p50: Array of daily p50 demand forecasts starting at t+1.

    Returns:
        Tuple (usable_stock, expiring_unusable_stock).
    """
    if not batches_remaining_life:
        return 0.0, 0.0

    p50 = np.asarray(daily_p50, dtype=np.float64)
    mean_p50 = float(np.mean(p50)) if len(p50) > 0 else 0.0

    def _cum_p50(days: int) -> float:
        if days <= 0:
            return 0.0
        if days <= len(p50):
            return float(np.sum(p50[:days]))
        return float(np.sum(p50)) + (days - len(p50)) * mean_p50

    usable_total = 0.0
    expiring_total = 0.0
    cum_consumed = 0.0

    for qty, rem_life in sorted(batches_remaining_life, key=lambda x: x[1]):
        if qty <= 0.0:
            continue
        if rem_life <= 0:
            expiring_total += qty
            continue
        max_sellable = _cum_p50(int(rem_life))
        avail = max(max_sellable - cum_consumed, 0.0)
        usable = min(float(qty), avail)
        usable_total += usable
        expiring_total += float(qty) - usable
        cum_consumed += usable

    return usable_total, expiring_total


def compute_cover_demand_normal(
    p10: np.ndarray,
    p50: np.ndarray,
    p90: np.ndarray,
    rho: float = 0.3,
) -> tuple[float, float]:
    """Approximate multi-day cover demand as Normal(mu_cover, sigma_cover^2).

    mu_d = p50_d
    sigma_d = max((p90_d - p10_d) / (2 * 1.2816), 0)
    mu_cover = sum(mu_d)
    var_cover = sum(sigma_d^2) + 2 * rho * sum_{i < j}(sigma_i * sigma_j)
    """
    mu_d = np.asarray(p50, dtype=np.float64)
    sigma_d = np.maximum(
        (np.asarray(p90, dtype=np.float64) - np.asarray(p10, dtype=np.float64)) / (2.0 * Z_90),
        0.0,
    )
    mu_cover = float(np.sum(mu_d))
    var_diag = float(np.sum(sigma_d**2))
    sum_sigma = float(np.sum(sigma_d))
    # sum_{i<j} sigma_i * sigma_j = 0.5 * ((sum sigma_i)^2 - sum sigma_i^2)
    cross_sum = 0.5 * (sum_sigma**2 - var_diag)
    var_cover = max(var_diag + 2.0 * rho * cross_sum, 0.0)
    return mu_cover, math.sqrt(var_cover)


def recommend_order(
    p10: np.ndarray | list[float],
    p50: np.ndarray | list[float],
    p90: np.ndarray | list[float],
    batches_remaining_life: list[tuple[float, int]],
    on_order: float,
    lead_time_days: int,
    shelf_life_days: int,
    shortage_cost: float,
    waste_cost: float,
    order_multiple: int,
    review_period: int = 1,
    rho: float = 0.3,
    z_delta: float = 0.0,
) -> dict[str, Any]:
    """Compute newsvendor replenishment recommendation for a single (store, item) at day t."""
    cover_days = int(lead_time_days) + int(review_period)
    cap_days = min(int(shelf_life_days), 7)
    req_len = max(cover_days, cap_days, 1)

    p10_pad = _pad_forecasts(np.asarray(p10, dtype=np.float64), req_len)
    p50_pad = _pad_forecasts(np.asarray(p50, dtype=np.float64), req_len)
    p90_pad = _pad_forecasts(np.asarray(p90, dtype=np.float64), req_len)

    mu_cover, sigma_cover = compute_cover_demand_normal(
        p10_pad[:cover_days],
        p50_pad[:cover_days],
        p90_pad[:cover_days],
        rho=rho,
    )

    cr = float(shortage_cost) / (float(shortage_cost) + float(waste_cost))
    cr_clipped = min(max(cr, 1e-6), 1.0 - 1e-6)
    z_cr = _STD_NORMAL.inv_cdf(cr_clipped)
    z_eff = z_cr + float(z_delta)
    target_demand = max(mu_cover + z_eff * sigma_cover, 0.0)

    usable_stock, projected_expiring = compute_usable_stock(batches_remaining_life, p50_pad)
    raw_order = target_demand - usable_stock - float(on_order)

    shelf_cap = float(np.sum(p90_pad[:cap_days]))
    capped_order = min(max(raw_order, 0.0), shelf_cap)

    mult = max(int(order_multiple), 1)
    if capped_order <= 0.0:
        recommended_qty = 0.0
    else:
        recommended_qty = float(math.ceil(capped_order / mult) * mult)

    daily_avg_p50 = float(np.mean(p50_pad[:cover_days]))
    total_avail = usable_stock + float(on_order)
    if daily_avg_p50 > 1e-6:
        coverage_days = round(total_avail / daily_avg_p50, 2)
    else:
        coverage_days = 0.0 if total_avail <= 0.0 else 999.0

    if projected_expiring > 1e-6:
        risk_flag = "expiry"
    elif total_avail < mu_cover:
        risk_flag = "stockout"
    elif total_avail > shelf_cap:
        risk_flag = "overstock"
    else:
        risk_flag = "normal"

    explanation = (
        f"Order {int(recommended_qty)} units (multiple={mult}): "
        f"CR={cr:.2f}, cover({cover_days}d)={mu_cover:.1f}±{sigma_cover:.1f}, "
        f"usable={usable_stock:.1f}, on_order={float(on_order):.1f}, risk={risk_flag}."
    )

    return {
        "recommended_qty": recommended_qty,
        "unrounded_capped_order": round(capped_order, 6),
        "rounding_excess": round(max(recommended_qty - capped_order, 0.0), 6),
        "target_service_level": round(cr, 4),
        "expected_cover_demand_mean": round(mu_cover, 4),
        "expected_cover_demand_std": round(sigma_cover, 4),
        "usable_stock": round(usable_stock, 4),
        "on_order": round(float(on_order), 4),
        "order_up_to_level": round(target_demand, 4),
        "cover_days": cover_days,
        "coverage_days": coverage_days,
        "risk_flag": risk_flag,
        "explanation": explanation,
    }
