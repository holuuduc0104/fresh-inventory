"""Seasonal-naive and moving-average baseline forecasters with rolling-origin evaluation."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from src.data.split import (
    TEST_END,
    TEST_START,
    VAL_END,
    VAL_START,
    get_rolling_origins,
    split_panel,
)
from src.models.metrics import compute_series_mase_scales, evaluate_predictions, wape

MA_CANDIDATE_WINDOWS = [7, 14, 28]


def predict_seasonal_naive(
    panel: pd.DataFrame,
    period_start: str,
    period_end: str,
) -> pd.DataFrame:
    """Forecast each day in [period_start, period_end] using same weekday 7 days prior.

    If the reference day (t - 7d) was store-closed, falls back 7*k days until an open
    day is found (or 0.0 if none).
    """
    df = panel[
        ["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed", "family"]
    ].copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["store_nbr", "item_nbr", "date"]).reset_index(drop=True)

    # Forward-fill last open weekday observation across 7-day steps
    open_sales = df["unit_sales"].where(df["is_store_closed"] == 0)
    df["weekday"] = df["date"].dt.day_of_week
    df["last_open_weekday_sales"] = (
        open_sales.groupby([df["store_nbr"], df["item_nbr"], df["weekday"]]).ffill()
    )
    df["y_pred"] = (
        df.groupby(["store_nbr", "item_nbr", "weekday"])["last_open_weekday_sales"]
        .shift(1)
        .fillna(0.0)
        .astype("float32")
    )

    windows = get_rolling_origins(period_start, period_end)
    frames = []
    for w in windows:
        mask = (df["date"] >= w.target_start) & (df["date"] <= w.target_end)
        chunk = df.loc[
            mask,
            ["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed", "family", "y_pred"],
        ].copy()
        chunk["origin"] = w.origin
        frames.append(chunk)

    return pd.concat(frames, ignore_index=True)


def predict_moving_average(
    panel: pd.DataFrame,
    period_start: str,
    period_end: str,
    window: int,
) -> pd.DataFrame:
    """Forecast each rolling-origin window using the trailing `window` open days up to origin."""
    df = panel[
        ["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed", "family"]
    ].copy()
    df["date"] = pd.to_datetime(df["date"])

    windows = get_rolling_origins(period_start, period_end)
    frames = []
    for w in windows:
        hist = df[(df["date"] <= w.origin) & (df["is_store_closed"] == 0)]
        # Take the last `window` open days per series
        tail_hist = hist.sort_values("date").groupby(["store_nbr", "item_nbr"]).tail(window)
        ma_preds = (
            tail_hist.groupby(["store_nbr", "item_nbr"], as_index=False)["unit_sales"]
            .mean()
            .rename(columns={"unit_sales": "y_pred"})
        )

        target_mask = (df["date"] >= w.target_start) & (df["date"] <= w.target_end)
        chunk = df.loc[
            target_mask,
            ["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed", "family"],
        ].merge(ma_preds, on=["store_nbr", "item_nbr"], how="left")
        chunk["y_pred"] = chunk["y_pred"].fillna(0.0).astype("float32")
        chunk["origin"] = w.origin
        frames.append(chunk)

    return pd.concat(frames, ignore_index=True)


def select_best_ma_window(
    panel: pd.DataFrame,
    candidates: list[int] = MA_CANDIDATE_WINDOWS,
) -> tuple[int, dict[int, float]]:
    """Select the moving-average window minimizing validation WAPE."""
    val_wapes: dict[int, float] = {}
    for w in candidates:
        preds = predict_moving_average(panel, VAL_START, VAL_END, window=w)
        open_preds = preds[preds["is_store_closed"] == 0]
        val_wapes[w] = round(wape(open_preds["unit_sales"], open_preds["y_pred"]), 6)

    best_window = min(val_wapes, key=lambda k: val_wapes[k])
    return best_window, val_wapes


def compute_wape_by_horizon(
    preds_df: pd.DataFrame,
    y_col: str = "unit_sales",
    pred_col: str = "y_pred",
) -> pd.DataFrame:
    """Compute WAPE per horizon h = (date - origin).days on open target rows."""
    sub = preds_df[preds_df["is_store_closed"] == 0].copy()
    sub["horizon"] = (pd.to_datetime(sub["date"]) - pd.to_datetime(sub["origin"])).dt.days
    rows = []
    for h, grp in sub.groupby("horizon"):
        rows.append({"horizon": int(h), "wape": round(wape(grp[y_col], grp[pred_col]), 6)})
    return pd.DataFrame(rows).sort_values("horizon").reset_index(drop=True)


def run_baselines(
    panel_path: Path,
    out_dir: Path,
) -> tuple[pd.DataFrame, dict]:
    """Run seasonal-naive and moving-average baselines and save metrics."""
    panel = pd.read_parquet(panel_path)
    train_df, _, _ = split_panel(panel)
    scales = compute_series_mase_scales(train_df, m=7)

    best_ma_window, ma_tuning_wapes = select_best_ma_window(panel)
    print(f"Moving-average validation WAPE by window: {ma_tuning_wapes}")
    print(f"Selected moving-average window: {best_ma_window} days")

    all_results = []
    for split_name, p_start, p_end in [
        ("validation", VAL_START, VAL_END),
        ("test", TEST_START, TEST_END),
    ]:
        sn_preds = predict_seasonal_naive(panel, p_start, p_end)
        sn_metrics = evaluate_predictions(sn_preds, scales)
        sn_metrics["model"] = "seasonal_naive"
        sn_metrics["split"] = split_name
        all_results.append(sn_metrics)

        ma_preds = predict_moving_average(panel, p_start, p_end, window=best_ma_window)
        ma_metrics = evaluate_predictions(ma_preds, scales)
        ma_metrics["model"] = f"moving_average_{best_ma_window}d"
        ma_metrics["split"] = split_name
        all_results.append(ma_metrics)

    results_df = pd.concat(all_results, ignore_index=True)[
        ["split", "model", "scope", "wape", "mase", "n_rows", "n_series"]
    ]

    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / "baselines.csv"
    json_path = out_dir / "baselines.json"
    results_df.to_csv(csv_path, index=False)

    payload = {
        "selected_ma_window": best_ma_window,
        "ma_validation_wape_by_window": {str(k): v for k, v in ma_tuning_wapes.items()},
        "results": results_df.to_dict(orient="records"),
    }
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print("\n=== Baseline Metrics (Overall & By Family) ===")
    print(results_df.to_string(index=False))
    return results_df, payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate baseline forecasting models.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--out-dir", type=Path, default=Path("artifacts/metrics"))
    args = parser.parse_args()

    run_baselines(panel_path=args.panel_path, out_dir=args.out_dir)


if __name__ == "__main__":
    main()
