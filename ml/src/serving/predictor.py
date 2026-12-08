"""Single-origin demand forecasting and newsvendor recommendation predictor."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.data.panel import _normalize_onpromotion, build_panel
from src.data.split import HORIZON_DAYS
from src.features.build_features import build_daily_origin_features
from src.models.lgbm_quantile import load_quantile_suite, predict_quantile_suite
from src.policy.newsvendor import recommend_order
from src.serving.schemas import ForecastItemInput


def load_tuned_c2_params(metrics_dir: Path) -> tuple[float, float]:
    """Load tuned Policy C2 (rho, z_delta) from simulation_results.json base scenario."""
    sim_path = metrics_dir / "simulation_results.json"
    if sim_path.exists():
        data = json.loads(sim_path.read_text(encoding="utf-8"))
        for row in data.get("tuning_summary", []):
            if row.get("scenario") == "base":
                return float(row.get("rho", 0.3)), float(row.get("best_delta_C2", -0.25))
    return 0.3, -0.25


def compute_model_version(meta: dict[str, Any]) -> str:
    """Derive a deterministic model version string from lgbm_metadata.json."""
    mode = str(meta.get("chosen_target_mode", "raw"))
    iters = meta.get("validation_metrics", {}).get("best_iterations", {})
    q10 = iters.get("q10", 0)
    q50 = iters.get("q50", 0)
    q90 = iters.get("q90", 0)
    return f"lgbm-quantile-{mode}-q10_{q10}-q50_{q50}-q90_{q90}"


def predict_single_origin(
    origin_date: str | pd.Timestamp,
    requested_pairs: list[tuple[int, int]],
    sales_hist_df: pd.DataFrame,
    positive_history_pairs: set[tuple[int, int]],
    future_promo_df: pd.DataFrame,
    tx_df: pd.DataFrame,
    items_df: pd.DataFrame,
    stores_df: pd.DataFrame,
    holidays_df: pd.DataFrame,
    oil_df: pd.DataFrame,
    boosters: dict[float, Any],
    meta: dict[str, Any],
    hist_start: str | pd.Timestamp | None = None,
    horizons: int = HORIZON_DAYS,
) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Predict P10/P50/P90 for horizons 1..7 at a single origin date.

    Reuses `build_panel()` and `build_daily_origin_features()` directly so
    serving features match the offline training/evaluation pipeline identically.
    """
    origin_ts = pd.Timestamp(origin_date)
    origin_str = origin_ts.strftime("%Y-%m-%d")
    if hist_start is None:
        hist_start_ts = max(pd.Timestamp("2016-08-16"), origin_ts - pd.Timedelta(days=40))
    else:
        hist_start_ts = pd.Timestamp(hist_start)
    hist_start_str = hist_start_ts.strftime("%Y-%m-%d")
    future_start_ts = origin_ts + pd.Timedelta(days=1)
    future_end_ts = origin_ts + pd.Timedelta(days=horizons)
    future_end_str = future_end_ts.strftime("%Y-%m-%d")

    cat_cats = meta["cat_categories"]
    known_stores = {int(s) for s in cat_cats["store_nbr"]}
    known_items = {int(i) for i in cat_cats["item_nbr"]}

    valid_pairs: list[tuple[int, int]] = []
    skipped: list[dict[str, Any]] = []
    seen_pairs: set[tuple[int, int]] = set()

    for s, i in requested_pairs:
        pair = (int(s), int(i))
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        if pair[0] not in known_stores or pair[1] not in known_items:
            skipped.append(
                {
                    "store_nbr": pair[0],
                    "item_nbr": pair[1],
                    "reason": "store_nbr or item_nbr is not in the trained model vocabulary",
                }
            )
        elif pair not in positive_history_pairs:
            skipped.append(
                {
                    "store_nbr": pair[0],
                    "item_nbr": pair[1],
                    "reason": f"no positive sales history on or before {origin_str}",
                }
            )
        else:
            valid_pairs.append(pair)

    if not valid_pairs:
        empty = pd.DataFrame(
            columns=["store_nbr", "item_nbr", "origin_date", "horizon", "target_date", "p10", "p50", "p90"]
        )
        return empty, skipped

    # Build causal panel up to origin_date using ALL stores/items present in metadata
    # so `open_store_dates` (is_store_closed) matches the offline panel identically.
    hist_sales = sales_hist_df.copy()
    if len(hist_sales) > 0:
        hist_sales["date"] = pd.to_datetime(hist_sales["date"])
        hist_sales = hist_sales[
            (hist_sales["date"] >= hist_start_ts) & (hist_sales["date"] <= origin_ts)
        ].copy()

    hist_panel, _ = build_panel(
        train_df=hist_sales,
        items_df=items_df,
        stores_df=stores_df,
        transactions_df=tx_df,
        start_date=hist_start_str,
        end_date=origin_str,
        drop_zero_train_end=None,
    )

    # Filter historical panel down to valid requested pairs
    valid_df = pd.DataFrame(valid_pairs, columns=["store_nbr", "item_nbr"])
    valid_df["store_nbr"] = valid_df["store_nbr"].astype("int16")
    valid_df["item_nbr"] = valid_df["item_nbr"].astype("int32")
    hist_panel = hist_panel.merge(valid_df, on=["store_nbr", "item_nbr"], how="inner")

    # Append 7 future target days [origin + 1 .. origin + horizons]
    future_dates = pd.date_range(start=future_start_ts, end=future_end_ts, freq="D")
    future_grid = valid_df.merge(
        pd.DataFrame({"date": future_dates}),
        how="cross",
    )

    if len(future_promo_df) > 0:
        fp = future_promo_df[["store_nbr", "item_nbr", "date", "onpromotion"]].copy()
        fp["date"] = pd.to_datetime(fp["date"])
        fp["store_nbr"] = fp["store_nbr"].astype("int16")
        fp["item_nbr"] = fp["item_nbr"].astype("int32")
        fp["onpromotion"] = _normalize_onpromotion(fp["onpromotion"])
        fp = fp.groupby(["store_nbr", "item_nbr", "date"], as_index=False)["onpromotion"].max()
        future_grid = future_grid.merge(fp, on=["store_nbr", "item_nbr", "date"], how="left")
        future_grid["onpromotion"] = future_grid["onpromotion"].fillna(0).astype("int8")
    else:
        future_grid["onpromotion"] = np.int8(0)

    future_grid["unit_sales"] = np.float32(0.0)
    future_grid["is_store_closed"] = np.int8(0)
    future_grid["is_filled_zero"] = np.int8(0)
    future_grid["transactions"] = np.int32(0)

    items_cols = items_df[["item_nbr", "family", "class", "perishable"]].copy()
    items_cols["item_nbr"] = items_cols["item_nbr"].astype("int32")
    items_cols["class"] = items_cols["class"].astype("int32")
    items_cols["perishable"] = items_cols["perishable"].astype("int8")
    future_grid = future_grid.merge(items_cols, on="item_nbr", how="left")

    store_meta_cols = ["store_nbr", "city", "type", "cluster"]
    if "state" in stores_df.columns:
        store_meta_cols.append("state")
    stores_cols = stores_df[store_meta_cols].copy()
    stores_cols["store_nbr"] = stores_cols["store_nbr"].astype("int16")
    stores_cols["cluster"] = stores_cols["cluster"].astype("int16")
    future_grid = future_grid.merge(stores_cols, on="store_nbr", how="left")

    future_grid = future_grid[hist_panel.columns]
    combined_panel = (
        pd.concat([hist_panel, future_grid], ignore_index=True)
        .sort_values(["store_nbr", "item_nbr", "date"])
        .reset_index(drop=True)
    )

    feats = build_daily_origin_features(
        panel=combined_panel,
        holidays_df=holidays_df,
        oil_df=oil_df,
        stores_df=stores_df,
        origin_start=origin_str,
        origin_end=origin_str,
        max_target_date=future_end_str,
        horizons=horizons,
    )

    target_mode = meta["chosen_target_mode"]
    p10, p50, p90 = predict_quantile_suite(boosters, feats, target_mode, cat_cats)

    out = feats[["store_nbr", "item_nbr", "origin_date", "horizon", "target_date"]].copy()
    out["p10"] = p10.astype("float64")
    out["p50"] = p50.astype("float64")
    out["p90"] = p90.astype("float64")
    out = out.sort_values(["store_nbr", "item_nbr", "horizon"]).reset_index(drop=True)
    return out, skipped


def build_recommendations_for_items(
    forecasts_df: pd.DataFrame,
    items: list[ForecastItemInput],
    skipped_pairs: set[tuple[int, int]],
    rho: float,
    z_delta: float,
) -> list[dict[str, Any]]:
    """Compute newsvendor recommendations for all non-skipped items."""
    grouped: dict[tuple[int, int], pd.DataFrame] = {}
    if len(forecasts_df) > 0:
        for (s, i), grp in forecasts_df.groupby(["store_nbr", "item_nbr"], sort=False):
            grouped[(int(s), int(i))] = grp.sort_values("horizon")

    recommendations: list[dict[str, Any]] = []
    for item in items:
        key = (int(item.store_nbr), int(item.item_nbr))
        if key in skipped_pairs or key not in grouped:
            continue

        grp = grouped[key]
        p10_arr = grp["p10"].to_numpy(dtype=np.float64)
        p50_arr = grp["p50"].to_numpy(dtype=np.float64)
        p90_arr = grp["p90"].to_numpy(dtype=np.float64)

        if item.batches is not None:
            batches_rem = [(float(b.qty), int(b.remaining_life_days)) for b in item.batches]
        elif item.usable_stock > 0:
            batches_rem = [(float(item.usable_stock), int(item.params.shelf_life_days))]
        else:
            batches_rem = []

        rec = recommend_order(
            p10=p10_arr,
            p50=p50_arr,
            p90=p90_arr,
            batches_remaining_life=batches_rem,
            on_order=float(item.on_order),
            lead_time_days=int(item.params.lead_time_days),
            shelf_life_days=int(item.params.shelf_life_days),
            shortage_cost=float(item.params.shortage_cost),
            waste_cost=float(item.params.waste_cost),
            order_multiple=int(item.params.order_multiple),
            review_period=1,
            rho=rho,
            z_delta=z_delta,
        )
        recommendations.append(
            {
                "store_nbr": key[0],
                "item_nbr": key[1],
                **rec,
            }
        )
    return recommendations


def load_predictor_bundle(
    models_dir: Path = Path("artifacts/models"),
    metrics_dir: Path = Path("artifacts/metrics"),
) -> dict[str, Any]:
    """Load trained boosters, metadata, model_version, and tuned Policy C2 parameters."""
    boosters, meta = load_quantile_suite(models_dir)
    rho, z_delta = load_tuned_c2_params(metrics_dir)
    model_version = compute_model_version(meta)
    return {
        "boosters": boosters,
        "meta": meta,
        "rho": rho,
        "z_delta": z_delta,
        "model_version": model_version,
    }
