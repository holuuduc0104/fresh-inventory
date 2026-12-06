"""Compute test-window forecast accuracy by product family without retraining."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.data.split import TEST_END, TEST_START, split_panel
from src.models.baselines import predict_moving_average, predict_seasonal_naive
from src.models.lgbm_quantile import load_quantile_suite, predict_quantile_suite
from src.models.metrics import (
    compute_series_mase_scales,
    evaluate_predictions,
    p10_p90_coverage,
    pinball_loss,
    wape,
)

MODEL_ORDER = ["seasonal naive", "moving average 7d", "LightGBM quantile"]


def _evaluate_lgbm(
    test_df: pd.DataFrame,
    scales: pd.Series,
    p10: np.ndarray,
    p50: np.ndarray,
    p90: np.ndarray,
) -> pd.DataFrame:
    """Compute overall and per-family WAPE, MASE, avg pinball loss, and P10-P90 coverage."""
    work = test_df[["store_nbr", "item_nbr", "family", "y"]].copy()
    work["p10"] = p10
    work["p50"] = p50
    work["p90"] = p90
    work = work.merge(scales.reset_index(), on=["store_nbr", "item_nbr"], how="left")

    def _agg(sub: pd.DataFrame, scope_name: str) -> dict[str, Any]:
        pb10 = pinball_loss(sub["y"], sub["p10"], 0.1)
        pb50 = pinball_loss(sub["y"], sub["p50"], 0.5)
        pb90 = pinball_loss(sub["y"], sub["p90"], 0.9)
        avg_pb = (pb10 + pb50 + pb90) / 3.0

        series_mae = (
            sub.assign(abs_err=(sub["y"] - sub["p50"]).abs())
            .groupby(["store_nbr", "item_nbr"], as_index=False)
            .agg(mae=("abs_err", "mean"), mase_scale=("mase_scale", "first"))
        )
        valid_s = series_mae[(series_mae["mase_scale"] > 0) & series_mae["mase_scale"].notna()]
        mase_val = (
            float((valid_s["mae"] / valid_s["mase_scale"]).mean())
            if len(valid_s) > 0
            else float("nan")
        )

        return {
            "scope": scope_name,
            "n_series": int(sub[["store_nbr", "item_nbr"]].drop_duplicates().shape[0]),
            "wape": round(wape(sub["y"], sub["p50"]), 6),
            "mase": round(mase_val, 6),
            "avg_pinball": round(avg_pb, 6),
            "coverage_p10_p90": round(p10_p90_coverage(sub["y"], sub["p10"], sub["p90"]), 6),
        }

    rows = [_agg(work, "OVERALL")]
    for fam, grp in work.groupby("family"):
        rows.append(_agg(grp, str(fam)))
    return pd.DataFrame(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Report test forecast accuracy by product family.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--features-path", type=Path, default=Path("data/processed/features.parquet"))
    parser.add_argument("--models-dir", type=Path, default=Path("artifacts/models"))
    parser.add_argument("--metrics-dir", type=Path, default=Path("artifacts/metrics"))
    args = parser.parse_args()

    panel = pd.read_parquet(args.panel_path)
    features = pd.read_parquet(args.features_path)
    boosters, meta = load_quantile_suite(args.models_dir)
    ref_table = pd.read_csv(args.metrics_dir / "forecast_accuracy_table.csv")

    train_panel, _, _ = split_panel(panel)
    scales = compute_series_mase_scales(train_panel, m=7)

    # 1. Seasonal naive
    sn_preds = predict_seasonal_naive(panel, TEST_START, TEST_END)
    sn_eval = evaluate_predictions(sn_preds, scales)
    sn_eval["model"] = "seasonal naive"
    sn_eval["avg_pinball"] = "N/A"
    sn_eval["coverage_p10_p90"] = "N/A"

    # 2. Moving average 7d
    ma_preds = predict_moving_average(panel, TEST_START, TEST_END, window=7)
    ma_eval = evaluate_predictions(ma_preds, scales)
    ma_eval["model"] = "moving average 7d"
    ma_eval["avg_pinball"] = "N/A"
    ma_eval["coverage_p10_p90"] = "N/A"

    # 3. LightGBM quantile (already trained model, no refit)
    test_df = features[features["split"] == "test"].reset_index(drop=True)
    p10, p50, p90 = predict_quantile_suite(
        boosters, test_df, meta["chosen_target_mode"], meta["cat_categories"]
    )
    lgbm_eval = _evaluate_lgbm(test_df, scales, p10, p50, p90)
    lgbm_eval["model"] = "LightGBM quantile"

    combined = pd.concat(
        [
            sn_eval[["scope", "n_series", "model", "wape", "mase", "avg_pinball", "coverage_p10_p90"]],
            ma_eval[["scope", "n_series", "model", "wape", "mase", "avg_pinball", "coverage_p10_p90"]],
            lgbm_eval[["scope", "n_series", "model", "wape", "mase", "avg_pinball", "coverage_p10_p90"]],
        ],
        ignore_index=True,
    )

    # Step 4 consistency check against forecast_accuracy_table.csv
    overall = combined[combined["scope"] == "OVERALL"].set_index("model")
    for _, ref_row in ref_table.iterrows():
        m = str(ref_row["model"])
        got = overall.loc[m]
        assert np.isclose(float(got["wape"]), float(ref_row["WAPE"]), atol=1e-6), (
            f"WAPE mismatch for {m}: {got['wape']} vs {ref_row['WAPE']}"
        )
        assert np.isclose(float(got["mase"]), float(ref_row["MASE"]), atol=1e-6), (
            f"MASE mismatch for {m}: {got['mase']} vs {ref_row['MASE']}"
        )
        if m == "LightGBM quantile":
            assert np.isclose(float(got["avg_pinball"]), float(ref_row["pinball loss"]), atol=1e-6), (
                f"Pinball mismatch: {got['avg_pinball']} vs {ref_row['pinball loss']}"
            )
            assert np.isclose(
                float(got["coverage_p10_p90"]), float(ref_row["P10-P90 coverage"]), atol=1e-6
            ), f"Coverage mismatch: {got['coverage_p10_p90']} vs {ref_row['P10-P90 coverage']}"

    print("=== Consistency Check vs forecast_accuracy_table.csv: PASSED ===")
    print(
        overall.loc[MODEL_ORDER, ["wape", "mase", "avg_pinball", "coverage_p10_p90"]]
        .rename(
            columns={
                "wape": "WAPE",
                "mase": "MASE",
                "avg_pinball": "pinball loss",
                "coverage_p10_p90": "P10-P90 coverage",
            }
        )
        .to_string()
    )

    # Save per-family table (5 families x 3 models = 15 rows)
    by_family = combined[combined["scope"] != "OVERALL"].copy()
    by_family["model_ord"] = by_family["model"].map({m: idx for idx, m in enumerate(MODEL_ORDER)})
    by_family = (
        by_family.sort_values(["scope", "model_ord"])
        .drop(columns=["model_ord"])
        .rename(
            columns={
                "scope": "family",
                "wape": "WAPE",
                "mase": "MASE",
                "avg_pinball": "pinball loss",
                "coverage_p10_p90": "P10-P90 coverage",
            }
        )
        .reset_index(drop=True)
    )

    out_path = args.metrics_dir / "forecast_accuracy_by_family.csv"
    by_family.to_csv(out_path, index=False)

    print(f"\n=== Saved {out_path} ({len(by_family)} rows) ===")
    print(by_family.to_string(index=False))


if __name__ == "__main__":
    main()
