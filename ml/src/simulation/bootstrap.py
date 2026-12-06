"""Paired bootstrap confidence intervals for total-cost differences across policies."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


def paired_bootstrap_cost_diff(
    cost_x: np.ndarray | pd.Series,
    cost_y: np.ndarray | pd.Series,
    n_resamples: int = 1000,
    seed: int = 42,
) -> dict[str, float]:
    """Paired bootstrap over store-item series for total-cost difference (cost_x - cost_y).

    Negative differences mean policy X is cheaper than policy Y.
    """
    cx = np.asarray(cost_x, dtype=np.float64)
    cy = np.asarray(cost_y, dtype=np.float64)
    if len(cx) != len(cy):
        raise ValueError(f"Mismatched lengths: {len(cx)} vs {len(cy)}")
    if len(cx) == 0:
        raise ValueError("Cannot bootstrap empty arrays")

    diff = cx - cy
    n = len(diff)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(int(n_resamples), n))
    boot_totals = diff[idx].sum(axis=1)

    return {
        "observed_diff": round(float(diff.sum()), 2),
        "mean_diff": round(float(boot_diffs_mean := np.mean(boot_totals)), 2),
        "ci95_low": round(float(np.percentile(boot_totals, 2.5)), 2),
        "ci95_high": round(float(np.percentile(boot_totals, 97.5)), 2),
        "share_x_cheaper": round(float(np.mean(boot_totals < 0.0)), 4),
    }


def run_scenario_bootstraps(
    series_cost_by_policy: dict[str, pd.Series],
    scenario: str,
    n_resamples: int = 1000,
    seed: int = 42,
) -> list[dict[str, Any]]:
    """Compute paired bootstrap comparisons (C2 vs A, C vs A, C vs B) for one scenario."""
    pairs = [
        ("C2 vs A", "proposed_lgbm_tuned", "baseline"),
        ("C vs A", "proposed_lgbm", "baseline"),
        ("C vs B", "proposed_lgbm", "classical_newsvendor"),
    ]
    rows: list[dict[str, Any]] = []
    for label, pol_x, pol_y in pairs:
        sx = series_cost_by_policy[pol_x].sort_index()
        sy = series_cost_by_policy[pol_y].sort_index()
        if not sx.index.equals(sy.index):
            raise ValueError(f"Series index mismatch for {label} in {scenario}")
        stats = paired_bootstrap_cost_diff(
            sx.to_numpy(dtype=np.float64),
            sy.to_numpy(dtype=np.float64),
            n_resamples=n_resamples,
            seed=seed,
        )
        rows.append(
            {
                "scenario": scenario,
                "comparison": label,
                "n_series": int(len(sx)),
                "n_resamples": int(n_resamples),
                **stats,
            }
        )
    return rows
