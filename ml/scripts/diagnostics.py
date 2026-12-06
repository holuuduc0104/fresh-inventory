"""Quick diagnostics and daily-origin test forecast generation (no model refit)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.data.split import TEST_END, TEST_START, TRAIN_END, split_panel
from src.features.build_features import assert_no_leakage, build_daily_origin_features
from src.models.baselines import predict_moving_average, predict_seasonal_naive
from src.models.lgbm_quantile import load_quantile_suite, predict_quantile_suite
from src.models.metrics import compute_series_mase_scales, wape


def _compute_daily_origin_baselines(
    panel: pd.DataFrame,
    daily_df: pd.DataFrame,
) -> pd.DataFrame:
    """Compute causal seasonal_naive and moving_average_7d predictions for daily_df rows."""
    p = panel[["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed"]].copy()
    p["date"] = pd.to_datetime(p["date"])
    p = p.sort_values(["store_nbr", "item_nbr", "date"]).reset_index(drop=True)

    open_sales = p["unit_sales"].where(p["is_store_closed"] == 0).astype("float32")
    p["_open_sales"] = open_sales
    p["_dow"] = p["date"].dt.day_of_week

    # Seasonal naive: last open observation on same weekday (target_date - 7d or 7*k if closed)
    p["_last_open_wk"] = p.groupby(["store_nbr", "item_nbr", "_dow"])["_open_sales"].ffill()
    p["sn_pred"] = (
        p.groupby(["store_nbr", "item_nbr", "_dow"])["_last_open_wk"]
        .shift(1)
        .fillna(0.0)
        .astype("float32")
    )
    sn_lookup = p[["store_nbr", "item_nbr", "date", "sn_pred"]].rename(
        columns={"date": "target_date"}
    )

    # Moving average 7d: mean of trailing 7 open days <= origin_date
    p["ma7_pred"] = (
        p.groupby(["store_nbr", "item_nbr"])["_open_sales"]
        .rolling(window=7, min_periods=1)
        .mean()
        .reset_index(level=[0, 1], drop=True)
        .fillna(0.0)
        .astype("float32")
    )
    ma_lookup = p[["store_nbr", "item_nbr", "date", "ma7_pred"]].rename(
        columns={"date": "origin_date"}
    )

    out = daily_df.merge(sn_lookup, on=["store_nbr", "item_nbr", "target_date"], how="left")
    out = out.merge(ma_lookup, on=["store_nbr", "item_nbr", "origin_date"], how="left")
    out["sn_pred"] = out["sn_pred"].fillna(0.0).astype("float32")
    out["ma7_pred"] = out["ma7_pred"].fillna(0.0).astype("float32")
    return out


def _generate_daily_forecasts(
    panel: pd.DataFrame,
    holidays_df: pd.DataFrame,
    oil_df: pd.DataFrame,
    stores_df: pd.DataFrame,
    boosters: Any,
    target_mode: str,
    cat_categories: dict[str, Any],
    origin_start: str,
    origin_end: str,
    max_target_date: str,
    out_path: Path,
    label: str,
) -> pd.DataFrame:
    """Build daily-origin features, check leakage, predict (no refit), and save parquet."""
    daily_feats = build_daily_origin_features(
        panel=panel,
        holidays_df=holidays_df,
        oil_df=oil_df,
        stores_df=stores_df,
        origin_start=origin_start,
        origin_end=origin_end,
        max_target_date=max_target_date,
        horizons=7,
    )
    assert_no_leakage(daily_feats, panel, n_samples=100, seed=42)
    print(f"\nLeakage check passed on 100 sampled {label} daily-origin rows.")

    d_p10, d_p50, d_p90 = predict_quantile_suite(boosters, daily_feats, target_mode, cat_categories)
    daily_out = daily_feats[
        ["store_nbr", "item_nbr", "family", "origin_date", "horizon", "target_date", "y"]
    ].copy()
    daily_out["p10"] = d_p10
    daily_out["p50"] = d_p50
    daily_out["p90"] = d_p90
    daily_out = _compute_daily_origin_baselines(panel, daily_out)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    daily_out.to_parquet(out_path, index=False)
    print(f"Saved daily-origin {label} forecasts: {len(daily_out):,} rows -> {out_path}")
    return daily_out


def main() -> None:
    parser = argparse.ArgumentParser(description="Run ML diagnostics and daily-origin test forecasts.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--features-path", type=Path, default=Path("data/processed/features.parquet"))
    parser.add_argument("--interim-dir", type=Path, default=Path("data/interim"))
    parser.add_argument("--models-dir", type=Path, default=Path("artifacts/models"))
    parser.add_argument("--metrics-dir", type=Path, default=Path("artifacts/metrics"))
    parser.add_argument(
        "--out-val-daily-path",
        type=Path,
        default=Path("data/processed/val_daily_forecasts.parquet"),
    )
    parser.add_argument(
        "--out-daily-path",
        type=Path,
        default=Path("data/processed/test_daily_forecasts.parquet"),
    )
    args = parser.parse_args()

    panel = pd.read_parquet(args.panel_path)
    features = pd.read_parquet(args.features_path)
    boosters, meta = load_quantile_suite(args.models_dir)
    target_mode = meta["chosen_target_mode"]
    cat_categories = meta["cat_categories"]

    # ------------------------------------------------------------------
    # (a) BREAD/BAKERY volume tertiles (weekly-origin test evaluation)
    # ------------------------------------------------------------------
    train_panel, _, _ = split_panel(panel)
    scales = compute_series_mase_scales(train_panel, m=7)

    bread_train = train_panel[
        (train_panel["family"] == "BREAD/BAKERY") & (train_panel["is_store_closed"] == 0)
    ]
    bread_vol = (
        bread_train.groupby(["store_nbr", "item_nbr"], as_index=False)["unit_sales"]
        .mean()
        .rename(columns={"unit_sales": "mean_train_sales"})
    )
    bread_vol["tertile"] = pd.qcut(
        bread_vol["mean_train_sales"], q=3, labels=["low", "mid", "high"]
    )

    test_feats = features[features["split"] == "test"].reset_index(drop=True)
    _, lgbm_p50, _ = predict_quantile_suite(boosters, test_feats, target_mode, cat_categories)
    lgbm_test_df = test_feats[["store_nbr", "item_nbr", "target_date", "family", "y"]].copy()
    lgbm_test_df["lgbm_pred"] = lgbm_p50

    sn_test = predict_seasonal_naive(panel, TEST_START, TEST_END)
    sn_test = sn_test[sn_test["is_store_closed"] == 0].rename(
        columns={"date": "target_date", "y_pred": "sn_pred"}
    )
    ma_test = predict_moving_average(panel, TEST_START, TEST_END, window=7)
    ma_test = ma_test[ma_test["is_store_closed"] == 0].rename(
        columns={"date": "target_date", "y_pred": "ma7_pred"}
    )

    bread_eval = (
        lgbm_test_df[lgbm_test_df["family"] == "BREAD/BAKERY"]
        .merge(
            sn_test[["store_nbr", "item_nbr", "target_date", "sn_pred"]],
            on=["store_nbr", "item_nbr", "target_date"],
            how="inner",
        )
        .merge(
            ma_test[["store_nbr", "item_nbr", "target_date", "ma7_pred"]],
            on=["store_nbr", "item_nbr", "target_date"],
            how="inner",
        )
        .merge(bread_vol, on=["store_nbr", "item_nbr"], how="inner")
        .merge(scales.reset_index(), on=["store_nbr", "item_nbr"], how="left")
    )

    tertile_rows: list[dict[str, Any]] = []
    for tert, grp in bread_eval.groupby("tertile", observed=True):
        n_ser = int(grp[["store_nbr", "item_nbr"]].drop_duplicates().shape[0])
        mean_sales = float(
            grp.groupby(["store_nbr", "item_nbr"])["mean_train_sales"].first().mean()
        )
        for m_name, p_col in [
            ("seasonal_naive", "sn_pred"),
            ("moving_average_7d", "ma7_pred"),
            ("lightgbm_quantile", "lgbm_pred"),
        ]:
            s_mae = (
                grp.assign(abs_err=(grp["y"] - grp[p_col]).abs())
                .groupby(["store_nbr", "item_nbr"], as_index=False)
                .agg(mae=("abs_err", "mean"), mase_scale=("mase_scale", "first"))
            )
            valid_s = s_mae[(s_mae["mase_scale"] > 0) & s_mae["mase_scale"].notna()]
            mase_val = float((valid_s["mae"] / valid_s["mase_scale"]).mean())
            tertile_rows.append(
                {
                    "tertile": str(tert),
                    "n_series": n_ser,
                    "mean_train_sales": round(mean_sales, 4),
                    "model": m_name,
                    "wape": round(wape(grp["y"], grp[p_col]), 6),
                    "mase": round(mase_val, 6),
                }
            )
    tertile_df = pd.DataFrame(tertile_rows)
    print("=== 0a) BREAD/BAKERY Test WAPE & MASE by Volume Tertile ===")
    print(tertile_df.to_string(index=False))

    # ------------------------------------------------------------------
    # (b) Train shares of onpromotion=1 and is_holiday=1 + gain ranks
    # ------------------------------------------------------------------
    train_feats = features[features["split"] == "train"]
    promo_share = float((train_feats["target_onpromotion"] == 1).mean())
    holiday_share = float((train_feats["is_holiday"] == 1).mean())

    imp_df = pd.read_csv(args.models_dir / "feature_importance_gain.csv").reset_index(drop=True)
    imp_df["gain_rank"] = np.arange(1, len(imp_df) + 1)
    total_feats = int(len(imp_df))
    target_feats_list = ["target_onpromotion", "promo_count_7", "is_holiday", "holiday_type"]
    ranks_df = imp_df[imp_df["feature"].isin(target_feats_list)][
        ["feature", "gain_rank", "gain_mean", "gain_q10", "gain_q50", "gain_q90"]
    ].copy()

    print("\n=== 0b) Train Shares & Feature Gain Ranks ===")
    print(f"Train rows with target_onpromotion=1: {promo_share:.4%}")
    print(f"Train rows with is_holiday=1:         {holiday_share:.4%}")
    print(f"Total features in model: {total_feats}")
    print(ranks_df.to_string(index=False))

    # ------------------------------------------------------------------
    # (c) Daily-origin validation & test forecasts (no model refit)
    # ------------------------------------------------------------------
    holidays_df = pd.read_csv(args.interim_dir / "holidays_events.csv")
    oil_df = pd.read_csv(args.interim_dir / "oil.csv")
    stores_df = pd.read_csv(args.interim_dir / "stores_small.csv")

    _generate_daily_forecasts(
        panel=panel,
        holidays_df=holidays_df,
        oil_df=oil_df,
        stores_df=stores_df,
        boosters=boosters,
        target_mode=target_mode,
        cat_categories=cat_categories,
        origin_start="2017-06-20",
        origin_end="2017-07-17",
        max_target_date="2017-07-18",
        out_path=args.out_val_daily_path,
        label="validation",
    )

    daily_out = _generate_daily_forecasts(
        panel=panel,
        holidays_df=holidays_df,
        oil_df=oil_df,
        stores_df=stores_df,
        boosters=boosters,
        target_mode=target_mode,
        cat_categories=cat_categories,
        origin_start="2017-07-18",
        origin_end="2017-08-14",
        max_target_date="2017-08-15",
        out_path=args.out_daily_path,
        label="test",
    )

    horizon_rows = []
    for h, grp in daily_out.groupby("horizon"):
        horizon_rows.append(
            {
                "horizon": int(h),
                "n_rows": int(len(grp)),
                "seasonal_naive": round(wape(grp["y"], grp["sn_pred"]), 6),
                "moving_average_7d": round(wape(grp["y"], grp["ma7_pred"]), 6),
                "lightgbm_quantile": round(wape(grp["y"], grp["p50"]), 6),
            }
        )
    horizon_df = pd.DataFrame(horizon_rows).sort_values("horizon").reset_index(drop=True)
    print("\n=== 0c) Daily-Origin Test WAPE by Horizon (h=1..7) ===")
    print(horizon_df.to_string(index=False))

    args.metrics_dir.mkdir(parents=True, exist_ok=True)
    diag_payload = {
        "bread_bakery_tertiles": tertile_rows,
        "train_onpromotion_share": round(promo_share, 6),
        "train_is_holiday_share": round(holiday_share, 6),
        "total_features": total_feats,
        "promo_holiday_gain_ranks": ranks_df.to_dict(orient="records"),
        "daily_origin_wape_by_horizon": horizon_rows,
    }
    (args.metrics_dir / "diagnostics.json").write_text(
        json.dumps(diag_payload, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
