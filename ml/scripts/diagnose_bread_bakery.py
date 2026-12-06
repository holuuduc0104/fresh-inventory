"""Diagnose BREAD/BAKERY waste causes, volume tertiles, and order_multiple=1 impact."""

from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
from typing import Any

import pandas as pd

from src.data.split import TEST_END, TEST_START, TRAIN_END, VAL_END, VAL_START
from src.policy.newsvendor import load_policy_config
from src.simulation.policies import (
    _build_series_inputs,
    compute_causal_rolling_stats,
    make_baseline_policy,
    make_fast_proposed_policy,
    precompute_proposed_cover,
    tune_baseline_z,
    tune_proposed_delta,
)
from src.simulation.simulator import simulate_series


def _build_forecast_lookup(daily_forecasts_path: Path, family: str = "BREAD/BAKERY"):
    df = pd.read_parquet(daily_forecasts_path)
    df = df[df["family"] == family].copy()
    df["origin_date"] = pd.to_datetime(df["origin_date"])
    df = df.sort_values(["store_nbr", "item_nbr", "origin_date", "horizon"])

    lookup = {}
    for (s, i), grp in df.groupby(["store_nbr", "item_nbr"], sort=False):
        by_origin = {}
        for orig, o_grp in grp.groupby("origin_date", sort=False):
            by_origin[pd.Timestamp(orig)] = (
                o_grp["p10"].to_numpy(dtype=float),
                o_grp["p50"].to_numpy(dtype=float),
                o_grp["p90"].to_numpy(dtype=float),
            )
        lookup[(int(s), int(i))] = by_origin
    return lookup


def _simulate_bread_series(
    bread_series: dict[tuple[int, int], dict[str, Any]],
    fp: dict[str, Any],
    policy_label: str,
    z_a: float,
    delta_c2: float,
    forecast_lookup: dict,
) -> pd.DataFrame:
    lead = int(fp["lead_time_days"])
    shelf = int(fp["shelf_life_days"])
    s_cost = float(fp["shortage_cost"])
    w_cost = float(fp["waste_cost"])
    mult = int(fp["order_multiple"])

    rows = []
    for (s, i), data in bread_series.items():
        init_stock = data["init_avg7"] * (lead + 1)
        if policy_label == "A":
            p_fn = make_baseline_policy(
                data["stats_7"], lead, mult, z=z_a, return_excess=True
            )
        elif policy_label in ("C", "C2"):
            d_val = 0.0 if policy_label == "C" else delta_c2
            pre = precompute_proposed_cover(
                forecast_lookup[(s, i)], lead, shelf, review_period=1, rho=0.3
            )
            p_fn = make_fast_proposed_policy(
                pre, s_cost, w_cost, mult, z_delta=d_val, return_excess=True
            )
        else:
            raise ValueError(policy_label)

        res = simulate_series(
            dates=data["dates"],
            demands=data["demands"],
            policy_fn=p_fn,
            lead_time_days=lead,
            shelf_life_days=shelf,
            shortage_cost=s_cost,
            waste_cost=w_cost,
            init_stock_qty=init_stock,
        )
        res["store_nbr"] = s
        res["item_nbr"] = i
        res["policy"] = policy_label
        rows.append(res)
    return pd.DataFrame(rows)


def _summarize_waste_and_orders(df: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for pol, grp in df.groupby("policy", sort=False):
        exp_tot = float(grp["total_expired"].sum())
        exp_shelf = float(grp["total_expired_on_shelf"].sum())
        exp_round = float(grp["total_expired_from_rounding"].sum())
        ord_cnt = int(grp["orders_placed_count"].sum())
        ord_units = float(grp["total_ordered_units"].sum())
        dem = float(grp["total_demanded"].sum())
        n_days = int(grp["n_open_days"].sum())
        rows.append(
            {
                "policy": pol,
                "total_expired": round(exp_tot, 2),
                "expired_on_shelf": round(exp_shelf, 2),
                "shelf_pct": round(100.0 * exp_shelf / exp_tot, 2) if exp_tot > 0 else 0.0,
                "expired_from_rounding": round(exp_round, 2),
                "rounding_pct": round(100.0 * exp_round / exp_tot, 2) if exp_tot > 0 else 0.0,
                "avg_order_size": round(ord_units / ord_cnt, 2) if ord_cnt > 0 else 0.0,
                "avg_ordered_per_day": round(ord_units / n_days, 2),
                "avg_daily_demand": round(dem / n_days, 2),
                "total_cost": round(float(grp["total_cost"].sum()), 2),
            }
        )
    return pd.DataFrame(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Diagnose BREAD/BAKERY simulation results.")
    parser.add_argument("--config-path", type=Path, default=Path("configs/config.yaml"))
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument(
        "--val-daily-forecasts-path",
        type=Path,
        default=Path("data/processed/val_daily_forecasts.parquet"),
    )
    parser.add_argument(
        "--daily-forecasts-path",
        type=Path,
        default=Path("data/processed/test_daily_forecasts.parquet"),
    )
    parser.add_argument(
        "--sim-results-path",
        type=Path,
        default=Path("artifacts/metrics/simulation_results.json"),
    )
    parser.add_argument("--metrics-dir", type=Path, default=Path("artifacts/metrics"))
    args = parser.parse_args()

    cfg = load_policy_config(args.config_path)
    base_families = copy.deepcopy(cfg["families"])
    bread_fp = base_families["BREAD/BAKERY"]

    sim_meta = json.loads(args.sim_results_path.read_text(encoding="utf-8"))
    base_tune = next(t for t in sim_meta["tuning_summary"] if t["scenario"] == "base")
    base_z_a = float(base_tune["best_z_A"])
    base_delta_c2 = float(base_tune["best_delta_C2"])

    panel = pd.read_parquet(args.panel_path)
    panel["date"] = pd.to_datetime(panel["date"])
    bread_panel = panel[panel["family"] == "BREAD/BAKERY"].copy()

    # Volume tertiles on train <= 2017-06-20
    bread_train = bread_panel[
        (bread_panel["date"] <= pd.Timestamp(TRAIN_END)) & (bread_panel["is_store_closed"] == 0)
    ]
    bread_vol = (
        bread_train.groupby(["store_nbr", "item_nbr"], as_index=False)["unit_sales"]
        .mean()
        .rename(columns={"unit_sales": "mean_train_sales"})
    )
    bread_vol["tertile"] = pd.qcut(
        bread_vol["mean_train_sales"], q=3, labels=["low", "mid", "high"]
    )

    stats_bread = compute_causal_rolling_stats(bread_panel)
    val_bread = _build_series_inputs(stats_bread, VAL_START, VAL_END)
    test_bread = _build_series_inputs(stats_bread, TEST_START, TEST_END)
    val_fcst = _build_forecast_lookup(args.val_daily_forecasts_path, "BREAD/BAKERY")
    test_fcst = _build_forecast_lookup(args.daily_forecasts_path, "BREAD/BAKERY")

    # Base scenario (order_multiple=6)
    res_a = _simulate_bread_series(test_bread, bread_fp, "A", base_z_a, base_delta_c2, test_fcst)
    res_c = _simulate_bread_series(test_bread, bread_fp, "C", base_z_a, base_delta_c2, test_fcst)
    res_c2 = _simulate_bread_series(test_bread, bread_fp, "C2", base_z_a, base_delta_c2, test_fcst)
    all_base = pd.concat([res_a, res_c, res_c2], ignore_index=True)

    waste_table = _summarize_waste_and_orders(all_base)
    print("=== BREAD/BAKERY Base (order_multiple=6): Waste by Cause & Order Size ===")
    print(waste_table.to_string(index=False))

    # Tertile split
    merged_tert = all_base.merge(bread_vol, on=["store_nbr", "item_nbr"], how="inner")
    tert_rows = []
    for tert in ["low", "mid", "high"]:
        t_sub = merged_tert[merged_tert["tertile"] == tert]
        for pol in ["A", "C", "C2"]:
            grp = t_sub[t_sub["policy"] == pol]
            dem = float(grp["total_demanded"].sum())
            sold = float(grp["total_sold"].sum())
            recv = float(grp["total_received"].sum())
            exp = float(grp["total_expired"].sum())
            tert_rows.append(
                {
                    "tertile": tert,
                    "policy": pol,
                    "n_series": int(len(grp)),
                    "mean_train_sales": round(float(grp["mean_train_sales"].mean()), 2),
                    "fill_rate": round(sold / dem, 4) if dem > 0 else 1.0,
                    "waste_rate": round(exp / recv, 4) if recv > 0 else 0.0,
                    "shortage_cost": round(float(grp["shortage_cost_total"].sum()), 2),
                    "waste_cost": round(float(grp["waste_cost_total"].sum()), 2),
                    "total_cost": round(float(grp["total_cost"].sum()), 2),
                    "expired_on_shelf": round(float(grp["total_expired_on_shelf"].sum()), 2),
                    "expired_from_rounding": round(float(grp["total_expired_from_rounding"].sum()), 2),
                }
            )
    tert_df = pd.DataFrame(tert_rows)
    print("\n=== BREAD/BAKERY Base Cost & Waste by Volume Tertile ===")
    print(tert_df.to_string(index=False))

    # Experiment: order_multiple = 1 for BREAD/BAKERY in memory only
    fams_m1 = copy.deepcopy(base_families)
    fams_m1["BREAD/BAKERY"]["order_multiple"] = 1
    bread_fp_m1 = fams_m1["BREAD/BAKERY"]

    # (1) With base tuned params (isolating order_multiple=1 effect)
    res_a_m1_fixed = _simulate_bread_series(test_bread, bread_fp_m1, "A", base_z_a, base_delta_c2, test_fcst)
    res_c_m1 = _simulate_bread_series(test_bread, bread_fp_m1, "C", base_z_a, base_delta_c2, test_fcst)
    res_c2_m1_fixed = _simulate_bread_series(test_bread, bread_fp_m1, "C2", base_z_a, base_delta_c2, test_fcst)

    # (2) Also re-tuned on BREAD/BAKERY validation with order_multiple=1
    z_a_m1, _ = tune_baseline_z(stats_bread, fams_m1, val_series=val_bread)
    delta_c2_m1, _ = tune_proposed_delta(val_bread, val_fcst, fams_m1, rho=0.3)
    res_a_m1_retuned = _simulate_bread_series(test_bread, bread_fp_m1, "A", z_a_m1, delta_c2_m1, test_fcst)
    res_c2_m1_retuned = _simulate_bread_series(test_bread, bread_fp_m1, "C2", z_a_m1, delta_c2_m1, test_fcst)

    def _m1_row(label: str, pol: str, df: pd.DataFrame) -> dict[str, Any]:
        dem = float(df["total_demanded"].sum())
        sold = float(df["total_sold"].sum())
        recv = float(df["total_received"].sum())
        exp = float(df["total_expired"].sum())
        return {
            "setting": label,
            "policy": pol,
            "fill_rate": round(sold / dem, 4),
            "waste_rate": round(exp / recv, 4),
            "expired_from_rounding": round(float(df["total_expired_from_rounding"].sum()), 2),
            "total_cost": round(float(df["total_cost"].sum()), 2),
        }

    m1_rows = [
        _m1_row(f"mult=6 (base z={base_z_a}, d={base_delta_c2})", "A", res_a),
        _m1_row(f"mult=6 (base z={base_z_a}, d={base_delta_c2})", "C", res_c),
        _m1_row(f"mult=6 (base z={base_z_a}, d={base_delta_c2})", "C2", res_c2),
        _m1_row(f"mult=1 (base z={base_z_a}, d={base_delta_c2})", "A", res_a_m1_fixed),
        _m1_row(f"mult=1 (base z={base_z_a}, d={base_delta_c2})", "C", res_c_m1),
        _m1_row(f"mult=1 (base z={base_z_a}, d={base_delta_c2})", "C2", res_c2_m1_fixed),
        _m1_row(f"mult=1 (retuned z={z_a_m1}, d={delta_c2_m1})", "A", res_a_m1_retuned),
        _m1_row(f"mult=1 (retuned z={z_a_m1}, d={delta_c2_m1})", "C2", res_c2_m1_retuned),
    ]
    m1_df = pd.DataFrame(m1_rows)
    print("\n=== BREAD/BAKERY Experiment: order_multiple = 1 (in-memory) ===")
    print(m1_df.to_string(index=False))

    args.metrics_dir.mkdir(parents=True, exist_ok=True)
    tert_df.to_csv(args.metrics_dir / "bread_bakery_diagnosis.csv", index=False)
    payload = {
        "base_tuned_params": {"z_A": base_z_a, "delta_C2": base_delta_c2},
        "retuned_m1_params": {"z_A": z_a_m1, "delta_C2": delta_c2_m1},
        "waste_and_orders": waste_table.to_dict(orient="records"),
        "tertile_breakdown": tert_rows,
        "order_multiple_1_experiment": m1_rows,
    }
    (args.metrics_dir / "bread_bakery_diagnosis.json").write_text(
        json.dumps(payload, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
