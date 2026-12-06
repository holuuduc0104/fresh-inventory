"""Evaluate LightGBM quantile models against baselines on validation and test splits."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.data.split import TEST_END, TEST_START, VAL_END, VAL_START, split_panel
from src.models.baselines import (
    compute_wape_by_horizon,
    predict_moving_average,
    predict_seasonal_naive,
)
from src.models.lgbm_quantile import (
    apply_conformal_calibration,
    fit_conformal_calibration,
    load_quantile_suite,
    predict_quantile_suite,
)
from src.models.metrics import (
    compute_series_mase_scales,
    p10_p90_coverage,
    pinball_loss,
    wape,
)


def _evaluate_quantile_df(
    df: pd.DataFrame,
    scales: pd.Series,
    p10: np.ndarray,
    p50: np.ndarray,
    p90: np.ndarray,
    split_name: str,
    model_name: str,
) -> pd.DataFrame:
    """Compute overall and per-family WAPE, MASE, pinball loss, and P10-P90 coverage."""
    work = df[["store_nbr", "item_nbr", "family", "y"]].copy()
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
            "split": split_name,
            "model": model_name,
            "scope": scope_name,
            "wape": round(wape(sub["y"], sub["p50"]), 6),
            "mase": round(mase_val, 6),
            "pinball_p10": round(pb10, 6),
            "pinball_p50": round(pb50, 6),
            "pinball_p90": round(pb90, 6),
            "avg_pinball": round(avg_pb, 6),
            "coverage_p10_p90": round(p10_p90_coverage(sub["y"], sub["p10"], sub["p90"]), 6),
            "n_rows": int(len(sub)),
            "n_series": int(sub[["store_nbr", "item_nbr"]].drop_duplicates().shape[0]),
        }

    rows = [_agg(work, "OVERALL")]
    for fam, grp in work.groupby("family"):
        rows.append(_agg(grp, str(fam)))

    return pd.DataFrame(rows)


def _lgbm_wape_by_horizon(df: pd.DataFrame, p50: np.ndarray) -> pd.DataFrame:
    """Compute WAPE per horizon h=1..7 for LightGBM p50 predictions."""
    sub = df[["horizon", "y"]].copy()
    sub["p50"] = p50
    rows = []
    for h, grp in sub.groupby("horizon"):
        rows.append({"horizon": int(h), "wape": round(wape(grp["y"], grp["p50"]), 6)})
    return pd.DataFrame(rows).sort_values("horizon").reset_index(drop=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate LightGBM quantile models vs baselines.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--features-path", type=Path, default=Path("data/processed/features.parquet"))
    parser.add_argument("--models-dir", type=Path, default=Path("artifacts/models"))
    parser.add_argument("--metrics-dir", type=Path, default=Path("artifacts/metrics"))
    args = parser.parse_args()

    panel = pd.read_parquet(args.panel_path)
    features = pd.read_parquet(args.features_path)
    boosters, meta = load_quantile_suite(args.models_dir)
    baselines_csv = pd.read_csv(args.metrics_dir / "baselines.csv")
    baselines_json = json.loads((args.metrics_dir / "baselines.json").read_text(encoding="utf-8"))
    ma_window = int(baselines_json["selected_ma_window"])

    train_panel, _, _ = split_panel(panel)
    scales = compute_series_mase_scales(train_panel, m=7)

    val_df = features[features["split"] == "validation"].reset_index(drop=True)
    test_df = features[features["split"] == "test"].reset_index(drop=True)

    target_mode = meta["chosen_target_mode"]
    cat_categories = meta["cat_categories"]

    val_p10, val_p50, val_p90 = predict_quantile_suite(boosters, val_df, target_mode, cat_categories)
    test_p10, test_p50, test_p90 = predict_quantile_suite(boosters, test_df, target_mode, cat_categories)

    # Assert exact alignment with baseline evaluation rows
    sn_val = predict_seasonal_naive(panel, VAL_START, VAL_END)
    sn_val_open = sn_val[sn_val["is_store_closed"] == 0]
    sn_test = predict_seasonal_naive(panel, TEST_START, TEST_END)
    sn_test_open = sn_test[sn_test["is_store_closed"] == 0]
    ma_test = predict_moving_average(panel, TEST_START, TEST_END, window=ma_window)
    ma_test_open = ma_test[ma_test["is_store_closed"] == 0]

    assert len(val_df) == len(sn_val_open), f"Val row mismatch: {len(val_df)} vs {len(sn_val_open)}"
    assert len(test_df) == len(sn_test_open), f"Test row mismatch: {len(test_df)} vs {len(sn_test_open)}"

    lgbm_val_df = _evaluate_quantile_df(
        val_df, scales, val_p10, val_p50, val_p90, "validation", "lightgbm_quantile"
    )
    lgbm_test_df = _evaluate_quantile_df(
        test_df, scales, test_p10, test_p50, test_p90, "test", "lightgbm_quantile"
    )

    all_lgbm_frames = [lgbm_val_df, lgbm_test_df]

    # Calibration check: if validation overall coverage outside [0.75, 0.85], compute calibrated variant
    val_cov = float(lgbm_val_df.loc[lgbm_val_df["scope"] == "OVERALL", "coverage_p10_p90"].iloc[0])
    calibration_triggered = not (0.75 <= val_cov <= 0.85)
    cal_params = None
    cal_summary = None

    if calibration_triggered:
        cal_params = fit_conformal_calibration(val_df, val_p10, val_p90, target_coverage=0.80)
        val_c10, val_c50, val_c90 = apply_conformal_calibration(
            val_df, val_p10, val_p50, val_p90, cal_params
        )
        test_c10, test_c50, test_c90 = apply_conformal_calibration(
            test_df, test_p10, test_p50, test_p90, cal_params
        )
        cal_val_df = _evaluate_quantile_df(
            val_df, scales, val_c10, val_c50, val_c90, "validation", "lightgbm_quantile_calibrated"
        )
        cal_test_df = _evaluate_quantile_df(
            test_df, scales, test_c10, test_c50, test_c90, "test", "lightgbm_quantile_calibrated"
        )
        all_lgbm_frames.extend([cal_val_df, cal_test_df])
        cal_summary = {
            "params": cal_params,
            "val_overall": cal_val_df[cal_val_df["scope"] == "OVERALL"].to_dict(orient="records")[0],
            "test_overall": cal_test_df[cal_test_df["scope"] == "OVERALL"].to_dict(orient="records")[0],
        }

    lgbm_results = pd.concat(all_lgbm_frames, ignore_index=True)

    # WAPE by horizon (h=1..7) on test set
    sn_h = compute_wape_by_horizon(sn_test).rename(columns={"wape": "seasonal_naive"})
    ma_h = compute_wape_by_horizon(ma_test).rename(columns={"wape": f"moving_average_{ma_window}d"})
    lgbm_h = _lgbm_wape_by_horizon(test_df, test_p50).rename(columns={"wape": "lightgbm_quantile"})
    horizon_table = sn_h.merge(ma_h, on="horizon").merge(lgbm_h, on="horizon")

    # Save lgbm.csv and lgbm.json
    args.metrics_dir.mkdir(parents=True, exist_ok=True)
    lgbm_results.to_csv(args.metrics_dir / "lgbm.csv", index=False)

    imp_df = pd.read_csv(args.models_dir / "feature_importance_gain.csv")
    top10_imp = imp_df.head(10).to_dict(orient="records")

    json_payload = {
        "chosen_target_mode": target_mode,
        "target_comparison": meta["target_comparison"],
        "calibration_triggered": calibration_triggered,
        "calibration": cal_summary,
        "wape_by_horizon_test": horizon_table.to_dict(orient="records"),
        "top10_features_gain": top10_imp,
        "results": lgbm_results.to_dict(orient="records"),
    }
    (args.metrics_dir / "lgbm.json").write_text(json.dumps(json_payload, indent=2), encoding="utf-8")

    # Build forecast_accuracy_table.csv (test overall)
    b_test = baselines_csv[(baselines_csv["split"] == "test") & (baselines_csv["scope"] == "OVERALL")]
    sn_row = b_test[b_test["model"] == "seasonal_naive"].iloc[0]
    ma_row = b_test[b_test["model"] == f"moving_average_{ma_window}d"].iloc[0]
    lgbm_row = lgbm_test_df[lgbm_test_df["scope"] == "OVERALL"].iloc[0]

    acc_table = pd.DataFrame(
        [
            {
                "model": "seasonal naive",
                "WAPE": sn_row["wape"],
                "MASE": sn_row["mase"],
                "pinball loss": "N/A",
                "P10-P90 coverage": "N/A",
            },
            {
                "model": f"moving average {ma_window}d",
                "WAPE": ma_row["wape"],
                "MASE": ma_row["mase"],
                "pinball loss": "N/A",
                "P10-P90 coverage": "N/A",
            },
            {
                "model": "LightGBM quantile",
                "WAPE": lgbm_row["wape"],
                "MASE": lgbm_row["mase"],
                "pinball loss": lgbm_row["avg_pinball"],
                "P10-P90 coverage": lgbm_row["coverage_p10_p90"],
            },
        ]
    )
    acc_table.to_csv(args.metrics_dir / "forecast_accuracy_table.csv", index=False)

    print("=== Validation Results (LightGBM) ===")
    print(lgbm_val_df.to_string(index=False))

    print("\n=== Test Overall Comparison (forecast_accuracy_table.csv) ===")
    print(acc_table.to_string(index=False))

    print("\n=== Test Comparison by Family (Baselines vs LightGBM) ===")
    b_test_all = baselines_csv[baselines_csv["split"] == "test"][
        ["model", "scope", "wape", "mase", "n_rows", "n_series"]
    ].copy()
    l_test_all = lgbm_test_df[
        ["model", "scope", "wape", "mase", "avg_pinball", "coverage_p10_p90", "n_rows", "n_series"]
    ].copy()
    comp_fam = pd.concat([b_test_all, l_test_all], ignore_index=True)
    print(comp_fam.to_string(index=False))

    if calibration_triggered and cal_summary is not None:
        print(
            f"\n[Calibration triggered: val coverage={val_cov:.4f} outside [0.75, 0.85]]"
        )
        print("Calibrated validation overall:", cal_summary["val_overall"])
        print("Calibrated test overall:      ", cal_summary["test_overall"])
    else:
        print(f"\n[Calibration NOT triggered: val coverage={val_cov:.4f} is within [0.75, 0.85]]")

    print("\n=== Test WAPE by Horizon (h=1..7) ===")
    print(horizon_table.to_string(index=False))


if __name__ == "__main__":
    main()
