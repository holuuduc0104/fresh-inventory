"""Run daily FIFO inventory simulations across base and sensitivity scenarios."""

from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from src.data.split import TEST_END, TEST_START, VAL_END, VAL_START
from src.policy.newsvendor import load_policy_config
from src.simulation.bootstrap import run_scenario_bootstraps
from src.simulation.policies import (
    Z_GRID,
    _build_series_inputs,
    compute_causal_rolling_stats,
    is_on_grid_bound,
    make_baseline_policy,
    make_classical_newsvendor_policy,
    make_fast_proposed_policy,
    precompute_proposed_cover,
    tune_baseline_z,
    tune_proposed_delta,
)
from src.simulation.simulator import aggregate_simulation_metrics, simulate_series


def _build_forecast_lookup(
    daily_forecasts_path: Path,
) -> dict[tuple[int, int], dict[pd.Timestamp, tuple[np.ndarray, np.ndarray, np.ndarray]]]:
    """Index daily-origin forecasts by (store_nbr, item_nbr) -> {origin_date: (p10, p50, p90)}."""
    df = pd.read_parquet(daily_forecasts_path)
    df["origin_date"] = pd.to_datetime(df["origin_date"])
    df = df.sort_values(["store_nbr", "item_nbr", "origin_date", "horizon"])

    lookup: dict[tuple[int, int], dict[pd.Timestamp, tuple[np.ndarray, np.ndarray, np.ndarray]]] = {}
    for (s, i), grp in df.groupby(["store_nbr", "item_nbr"], sort=False):
        key = (int(s), int(i))
        by_origin: dict[pd.Timestamp, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
        for orig, o_grp in grp.groupby("origin_date", sort=False):
            by_origin[pd.Timestamp(orig)] = (
                o_grp["p10"].to_numpy(dtype=np.float64),
                o_grp["p50"].to_numpy(dtype=np.float64),
                o_grp["p90"].to_numpy(dtype=np.float64),
            )
        lookup[key] = by_origin
    return lookup


def _run_policy_on_test(
    test_series: dict[tuple[int, int], dict[str, Any]],
    family_params: dict[str, dict[str, Any]],
    policy_kind: str,
    baseline_z: float | None = None,
    forecast_lookup: dict[tuple[int, int], dict[pd.Timestamp, tuple[np.ndarray, np.ndarray, np.ndarray]]] | None = None,
    rho: float = 0.3,
    z_delta: float = 0.0,
) -> tuple[pd.DataFrame, pd.Series]:
    """Simulate a single policy across all test series; return (agg_df, series_cost_Series)."""
    rows: list[dict[str, Any]] = []
    for (s, i), data in test_series.items():
        fam = data["family"]
        fp = family_params[fam]
        lead = int(fp["lead_time_days"])
        shelf = int(fp["shelf_life_days"])
        s_cost = float(fp["shortage_cost"])
        w_cost = float(fp["waste_cost"])
        mult = int(fp["order_multiple"])
        init_stock = data["init_avg7"] * (lead + 1)

        if policy_kind == "baseline":
            assert baseline_z is not None
            p_fn = make_baseline_policy(
                stats_by_date=data["stats_7"],
                lead_time_days=lead,
                order_multiple=mult,
                z=baseline_z,
            )
        elif policy_kind == "classical_newsvendor":
            p_fn = make_classical_newsvendor_policy(
                stats_by_date=data["stats_28"],
                lead_time_days=lead,
                shelf_life_days=shelf,
                shortage_cost=s_cost,
                waste_cost=w_cost,
                order_multiple=mult,
            )
        elif policy_kind in ("proposed_lgbm", "proposed_lgbm_tuned"):
            assert forecast_lookup is not None
            pre = precompute_proposed_cover(
                forecast_lookup[(s, i)],
                lead_time_days=lead,
                shelf_life_days=shelf,
                review_period=1,
                rho=rho,
            )
            p_fn = make_fast_proposed_policy(
                precomputed_cover=pre,
                shortage_cost=s_cost,
                waste_cost=w_cost,
                order_multiple=mult,
                z_delta=z_delta,
            )
        else:
            raise ValueError(f"Unknown policy_kind: {policy_kind}")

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
        res["family"] = fam
        rows.append(res)

    series_df = pd.DataFrame(rows)
    cost_series = series_df.set_index(["store_nbr", "item_nbr"])["total_cost"]
    return aggregate_simulation_metrics(series_df), cost_series


def _make_scenario_params(
    base_families: dict[str, dict[str, Any]],
    scenario: str,
) -> dict[str, dict[str, Any]]:
    """Return modified family parameters for a sensitivity scenario."""
    fams = copy.deepcopy(base_families)
    if scenario in ("base", "rho_0", "rho_1"):
        return fams
    for fp in fams.values():
        if scenario == "shortage_cost_x2":
            fp["shortage_cost"] = round(float(fp["shortage_cost"]) * 2.0, 4)
        elif scenario == "waste_cost_x2":
            fp["waste_cost"] = round(float(fp["waste_cost"]) * 2.0, 4)
        elif scenario == "lead_time_plus_1":
            fp["lead_time_days"] = int(fp["lead_time_days"]) + 1
        elif scenario == "shelf_life_minus_1":
            fp["shelf_life_days"] = max(1, int(fp["shelf_life_days"]) - 1)
    return fams


def _plot_simulation_figures(overall_df: pd.DataFrame, figures_dir: Path) -> None:
    """Save 2 simulation summary figures: total cost by scenario, fill rate vs waste rate."""
    figures_dir.mkdir(parents=True, exist_ok=True)

    main_scenarios = [
        "base",
        "shortage_cost_x2",
        "waste_cost_x2",
        "lead_time_plus_1",
        "shelf_life_minus_1",
    ]
    sub = overall_df[overall_df["scenario"].isin(main_scenarios)].copy()
    pivot = sub.pivot(index="scenario", columns="policy", values="total_cost").reindex(main_scenarios)
    col_order = [
        c
        for c in ["baseline", "classical_newsvendor", "proposed_lgbm", "proposed_lgbm_tuned"]
        if c in pivot.columns
    ]
    pivot = pivot[col_order]

    ax = pivot.plot(kind="bar", figsize=(11, 5), color=["#64748b", "#f59e0b", "#3b82f6", "#16a34a"])
    ax.set_title("Test Period Total Cost by Scenario and Policy")
    ax.set_xlabel("Scenario")
    ax.set_ylabel("Total Cost ($)")
    ax.legend(["Baseline (A)", "Classical (B)", "Proposed C (delta=0)", "Proposed C2 (tuned)"])
    plt.xticks(rotation=20, ha="right")
    plt.tight_layout()
    plt.savefig(figures_dir / "sim_total_cost_by_scenario.png", dpi=150)
    plt.close()

    fig, ax = plt.subplots(figsize=(8, 5))
    colors = {
        "baseline": "#64748b",
        "classical_newsvendor": "#f59e0b",
        "proposed_lgbm": "#3b82f6",
        "proposed_lgbm_tuned": "#16a34a",
    }
    labels = {
        "baseline": "Baseline (A)",
        "classical_newsvendor": "Classical (B)",
        "proposed_lgbm": "Proposed C (delta=0)",
        "proposed_lgbm_tuned": "Proposed C2 (tuned)",
    }
    for pol in ["baseline", "classical_newsvendor", "proposed_lgbm", "proposed_lgbm_tuned"]:
        p_df = overall_df[overall_df["policy"] == pol]
        ax.scatter(
            p_df["waste_rate"] * 100.0,
            p_df["fill_rate"] * 100.0,
            s=75,
            alpha=0.85,
            color=colors[pol],
            label=labels[pol],
        )
        for _, r in p_df.iterrows():
            ax.annotate(
                str(r["scenario"]),
                (r["waste_rate"] * 100.0, r["fill_rate"] * 100.0),
                fontsize=7,
                xytext=(4, 3),
                textcoords="offset points",
            )
    ax.set_title("Fill Rate vs Waste Rate Across Scenarios")
    ax.set_xlabel("Waste Rate (% of received)")
    ax.set_ylabel("Fill Rate (% of demanded)")
    ax.legend()
    ax.grid(True, linestyle="--", alpha=0.4)
    fig.tight_layout()
    fig.savefig(figures_dir / "sim_fill_rate_vs_waste_rate.png", dpi=150)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run inventory policy simulations.")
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
    parser.add_argument("--metrics-dir", type=Path, default=Path("artifacts/metrics"))
    parser.add_argument("--figures-dir", type=Path, default=Path("artifacts/figures"))
    args = parser.parse_args()

    cfg = load_policy_config(args.config_path)
    base_families = cfg["families"]

    print(
        f"Search grid: [{Z_GRID[0]}, {Z_GRID[-1]}] step={round(Z_GRID[1] - Z_GRID[0], 4)} "
        f"({len(Z_GRID)} points)"
    )

    panel = pd.read_parquet(args.panel_path)
    stats_panel = compute_causal_rolling_stats(panel)
    val_series = _build_series_inputs(stats_panel, VAL_START, VAL_END)
    test_series = _build_series_inputs(stats_panel, TEST_START, TEST_END)
    val_forecast_lookup = _build_forecast_lookup(args.val_daily_forecasts_path)
    test_forecast_lookup = _build_forecast_lookup(args.daily_forecasts_path)

    scenarios = [
        ("base", 0.3),
        ("shortage_cost_x2", 0.3),
        ("waste_cost_x2", 0.3),
        ("lead_time_plus_1", 0.3),
        ("shelf_life_minus_1", 0.3),
        ("rho_0", 0.0),
        ("rho_1", 1.0),
    ]

    all_frames: list[pd.DataFrame] = []
    tuning_summary: list[dict[str, Any]] = []
    bootstrap_rows: list[dict[str, Any]] = []
    base_ab_cache: dict[str, tuple[pd.DataFrame, pd.Series]] = {}

    for scen_name, rho_val in scenarios:
        fams = _make_scenario_params(base_families, scen_name)

        if scen_name in ("rho_0", "rho_1"):
            base_tune = next(t for t in tuning_summary if t["scenario"] == "base")
            best_z = float(base_tune["best_z_A"])
            base_df, base_cost_s = base_ab_cache["baseline"]
            base_df = base_df.copy()
            base_df["scenario"] = scen_name
            clas_df, clas_cost_s = base_ab_cache["classical_newsvendor"]
            clas_df = clas_df.copy()
            clas_df["scenario"] = scen_name
        else:
            best_z, _ = tune_baseline_z(stats_panel, fams, val_series=val_series)
            base_df, base_cost_s = _run_policy_on_test(
                test_series, fams, "baseline", baseline_z=best_z
            )
            base_df["scenario"] = scen_name
            base_df["policy"] = "baseline"
            base_df["rho"] = np.nan

            clas_df, clas_cost_s = _run_policy_on_test(
                test_series, fams, "classical_newsvendor"
            )
            clas_df["scenario"] = scen_name
            clas_df["policy"] = "classical_newsvendor"
            clas_df["rho"] = np.nan

            if scen_name == "base":
                base_ab_cache["baseline"] = (base_df.copy(), base_cost_s)
                base_ab_cache["classical_newsvendor"] = (clas_df.copy(), clas_cost_s)

        # Policy C (no tuning, delta=0.0)
        prop_df, prop_cost_s = _run_policy_on_test(
            test_series,
            fams,
            "proposed_lgbm",
            forecast_lookup=test_forecast_lookup,
            rho=rho_val,
            z_delta=0.0,
        )
        prop_df["scenario"] = scen_name
        prop_df["policy"] = "proposed_lgbm"
        prop_df["rho"] = rho_val

        # Policy C2 (validation-tuned delta)
        best_delta, _ = tune_proposed_delta(
            val_series=val_series,
            val_forecast_lookup=val_forecast_lookup,
            family_params=fams,
            rho=rho_val,
        )
        prop2_df, prop2_cost_s = _run_policy_on_test(
            test_series,
            fams,
            "proposed_lgbm_tuned",
            forecast_lookup=test_forecast_lookup,
            rho=rho_val,
            z_delta=best_delta,
        )
        prop2_df["scenario"] = scen_name
        prop2_df["policy"] = "proposed_lgbm_tuned"
        prop2_df["rho"] = rho_val

        tuning_summary.append(
            {
                "scenario": scen_name,
                "rho": rho_val,
                "best_z_A": best_z,
                "A_on_bound": is_on_grid_bound(best_z, Z_GRID),
                "best_delta_C2": best_delta,
                "C2_on_bound": is_on_grid_bound(best_delta, Z_GRID),
            }
        )

        # Paired bootstrap over 498 series (1000 resamples, seed=42)
        series_costs = {
            "baseline": base_cost_s,
            "classical_newsvendor": clas_cost_s,
            "proposed_lgbm": prop_cost_s,
            "proposed_lgbm_tuned": prop2_cost_s,
        }
        bootstrap_rows.extend(
            run_scenario_bootstraps(series_costs, scenario=scen_name, n_resamples=1000, seed=42)
        )

        all_frames.extend([base_df, clas_df, prop_df, prop2_df])

    results_df = pd.concat(all_frames, ignore_index=True)
    cols = [
        "scenario",
        "policy",
        "rho",
        "scope",
        "n_series",
        "fill_rate",
        "waste_rate",
        "avg_inventory_units",
        "avg_inventory_days_of_cover",
        "stockout_day_share",
        "total_cost",
        "total_demanded",
        "total_sold",
        "total_lost",
        "total_expired",
        "total_received",
    ]
    results_df = results_df[cols]

    args.metrics_dir.mkdir(parents=True, exist_ok=True)
    results_df.to_csv(args.metrics_dir / "simulation_results.csv", index=False)

    # Base scenario table: A vs C vs C2
    base_ov = results_df[(results_df["scenario"] == "base") & (results_df["scope"] == "OVERALL")]
    b_row = base_ov[base_ov["policy"] == "baseline"].iloc[0]
    p_row = base_ov[base_ov["policy"] == "proposed_lgbm"].iloc[0]
    p2_row = base_ov[base_ov["policy"] == "proposed_lgbm_tuned"].iloc[0]

    base_table = pd.DataFrame(
        [
            {
                "Metric": "fill rate",
                "Baseline (A)": round(float(b_row["fill_rate"]), 4),
                "Proposed (C)": round(float(p_row["fill_rate"]), 4),
                "Proposed (C2)": round(float(p2_row["fill_rate"]), 4),
                "C2 vs A": f"{(float(p2_row['fill_rate']) - float(b_row['fill_rate'])) * 100.0:+.2f} pp",
            },
            {
                "Metric": "waste rate",
                "Baseline (A)": round(float(b_row["waste_rate"]), 4),
                "Proposed (C)": round(float(p_row["waste_rate"]), 4),
                "Proposed (C2)": round(float(p2_row["waste_rate"]), 4),
                "C2 vs A": f"{(float(p2_row['waste_rate']) - float(b_row['waste_rate'])) * 100.0:+.2f} pp",
            },
            {
                "Metric": "average inventory",
                "Baseline (A)": f"{float(b_row['avg_inventory_units']):.2f} ({float(b_row['avg_inventory_days_of_cover']):.2f}d)",
                "Proposed (C)": f"{float(p_row['avg_inventory_units']):.2f} ({float(p_row['avg_inventory_days_of_cover']):.2f}d)",
                "Proposed (C2)": f"{float(p2_row['avg_inventory_units']):.2f} ({float(p2_row['avg_inventory_days_of_cover']):.2f}d)",
                "C2 vs A": f"{((float(p2_row['avg_inventory_units']) - float(b_row['avg_inventory_units'])) / float(b_row['avg_inventory_units'])) * 100.0:+.2f}%",
            },
            {
                "Metric": "total cost",
                "Baseline (A)": round(float(b_row["total_cost"]), 2),
                "Proposed (C)": round(float(p_row["total_cost"]), 2),
                "Proposed (C2)": round(float(p2_row["total_cost"]), 2),
                "C2 vs A": f"{((float(p2_row['total_cost']) - float(b_row['total_cost'])) / float(b_row['total_cost'])) * 100.0:+.2f}%",
            },
        ]
    )
    base_table.to_csv(args.metrics_dir / "policy_simulation_table.csv", index=False)

    overall_df = results_df[results_df["scope"] == "OVERALL"][
        [
            "scenario",
            "policy",
            "rho",
            "fill_rate",
            "waste_rate",
            "avg_inventory_units",
            "avg_inventory_days_of_cover",
            "stockout_day_share",
            "total_cost",
        ]
    ].reset_index(drop=True)
    overall_df.to_csv(args.metrics_dir / "policy_sensitivity_table.csv", index=False)

    boot_df = pd.DataFrame(bootstrap_rows)
    boot_df.to_csv(args.metrics_dir / "bootstrap_results.csv", index=False)

    tuning_df = pd.DataFrame(tuning_summary)

    json_payload = {
        "z_grid": {"min": Z_GRID[0], "max": Z_GRID[-1], "step": round(Z_GRID[1] - Z_GRID[0], 4), "len": len(Z_GRID)},
        "tuning_summary": tuning_summary,
        "base_table": base_table.to_dict(orient="records"),
        "overall_sensitivity": overall_df.to_dict(orient="records"),
        "bootstrap": bootstrap_rows,
        "all_results": results_df.to_dict(orient="records"),
    }
    (args.metrics_dir / "simulation_results.json").write_text(
        json.dumps(json_payload, indent=2), encoding="utf-8"
    )

    _plot_simulation_figures(overall_df, args.figures_dir)

    print("\n=== Tuned Policy A (z) and Policy C2 (delta) per Scenario ===")
    print(tuning_df.to_string(index=False))

    print("\n=== Base Scenario Comparison (policy_simulation_table.csv) ===")
    print(base_table.to_string(index=False))

    print("\n=== Sensitivity Scenarios (Overall, A / B / C / C2) ===")
    print(overall_df.to_string(index=False))

    print("\n=== Paired Bootstrap Results (1000 resamples, seed=42) ===")
    print(boot_df.to_string(index=False))


if __name__ == "__main__":
    main()
