"""Global LightGBM quantile models (P10/P50/P90), post-processing, and conformal calibration."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal

import lightgbm as lgb
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from src.models.metrics import p10_p90_coverage, pinball_loss, wape

QUANTILES: tuple[float, ...] = (0.1, 0.5, 0.9)
SCALE_FLOOR = 0.5

CATEGORICAL_FEATURES: list[str] = [
    "store_nbr",
    "item_nbr",
    "family",
    "class",
    "cluster",
    "type",
    "holiday_type",
]

NUMERIC_FEATURES: list[str] = [
    "horizon",
    "sales_lag_0",
    "sales_lag_1",
    "sales_lag_2",
    "sales_lag_6",
    "sw_lag_7",
    "sw_lag_14",
    "sw_lag_21",
    "sw_lag_28",
    "sw_lag_mean",
    "roll_mean_7",
    "roll_std_7",
    "roll_max_7",
    "roll_mean_14",
    "roll_std_14",
    "roll_max_14",
    "roll_mean_28",
    "roll_std_28",
    "roll_max_28",
    "zero_share_28",
    "series_scale",
    "dow",
    "day",
    "month",
    "weekofyear",
    "is_payday",
    "days_since_payday",
    "target_onpromotion",
    "promo_count_7",
    "is_holiday",
    "store_tx_mean_7",
    "oil_lag_0",
]

FEATURE_COLS: list[str] = CATEGORICAL_FEATURES + NUMERIC_FEATURES


def get_scale_divisor(df: pd.DataFrame, floor: float = SCALE_FLOOR) -> np.ndarray:
    """Compute safe positive scale divisor from `series_scale`."""
    raw = df["series_scale"].to_numpy(dtype=np.float32)
    clean = np.where(np.isnan(raw), 1.0, raw).astype(np.float32)
    return np.maximum(clean, np.float32(floor)).astype(np.float32)


def extract_cat_categories(df: pd.DataFrame) -> dict[str, list[Any]]:
    """Extract sorted unique category levels for categorical columns."""
    cats: dict[str, list[Any]] = {}
    for col in CATEGORICAL_FEATURES:
        vals = df[col].dropna().unique().tolist()
        cats[col] = sorted(vals, key=lambda x: str(x))
    return cats


def prepare_feature_matrix(
    df: pd.DataFrame,
    cat_categories: dict[str, list[Any]],
) -> pd.DataFrame:
    """Build feature matrix with consistent categorical dtypes and float32 numerics."""
    X = pd.DataFrame(index=df.index)
    for col in CATEGORICAL_FEATURES:
        X[col] = pd.Categorical(df[col], categories=cat_categories[col])
    for col in NUMERIC_FEATURES:
        X[col] = df[col].to_numpy(dtype=np.float32)
    return X


def postprocess_quantiles(
    p10: np.ndarray,
    p50: np.ndarray,
    p90: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Enforce non-crossing (p10 <= p50 <= p90) and non-negativity (>= 0)."""
    stacked = np.column_stack([p10, p50, p90]).astype(np.float32)
    stacked = np.clip(stacked, 0.0, None)
    stacked = np.sort(stacked, axis=1)
    return stacked[:, 0], stacked[:, 1], stacked[:, 2]


def train_quantile_suite(
    train_df: pd.DataFrame,
    val_df: pd.DataFrame,
    target_mode: Literal["raw", "scaled"] = "raw",
    cat_categories: dict[str, list[Any]] | None = None,
    num_boost_round: int = 1500,
    stopping_rounds: int = 50,
    extra_params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Train three global LightGBM quantile models (0.1, 0.5, 0.9)."""
    if cat_categories is None:
        cat_categories = extract_cat_categories(train_df)

    X_train = prepare_feature_matrix(train_df, cat_categories)
    X_val = prepare_feature_matrix(val_df, cat_categories)

    y_train_raw = train_df["y"].to_numpy(dtype=np.float32)
    y_val_raw = val_df["y"].to_numpy(dtype=np.float32)

    if target_mode == "scaled":
        train_div = get_scale_divisor(train_df)
        val_div = get_scale_divisor(val_df)
        y_train_target = (y_train_raw / train_div).astype(np.float32)
        y_val_target = (y_val_raw / val_div).astype(np.float32)
    else:
        val_div = np.ones(len(val_df), dtype=np.float32)
        y_train_target = y_train_raw
        y_val_target = y_val_raw

    base_params: dict[str, Any] = {
        "objective": "quantile",
        "metric": "quantile",
        "learning_rate": 0.05,
        "num_leaves": 31,
        "min_data_in_leaf": 100,
        "feature_fraction": 0.8,
        "bagging_fraction": 0.8,
        "bagging_freq": 1,
        "verbose": -1,
        "seed": 42,
        "n_jobs": 4,
    }
    if extra_params:
        base_params.update(extra_params)

    boosters: dict[float, lgb.Booster] = {}
    raw_val_preds: dict[float, np.ndarray] = {}
    best_iters: dict[str, int] = {}

    dtrain = lgb.Dataset(
        X_train,
        label=y_train_target,
        categorical_feature=CATEGORICAL_FEATURES,
        free_raw_data=False,
    )
    dval = lgb.Dataset(
        X_val,
        label=y_val_target,
        reference=dtrain,
        categorical_feature=CATEGORICAL_FEATURES,
        free_raw_data=False,
    )

    for q in QUANTILES:
        params = dict(base_params)
        params["alpha"] = q
        booster = lgb.train(
            params,
            dtrain,
            num_boost_round=num_boost_round,
            valid_sets=[dval],
            callbacks=[lgb.early_stopping(stopping_rounds=stopping_rounds, verbose=False)],
        )
        boosters[q] = booster
        best_iters[f"q{int(q * 100)}"] = int(booster.best_iteration or num_boost_round)
        pred = booster.predict(X_val, num_iteration=booster.best_iteration).astype(np.float32)
        if target_mode == "scaled":
            pred = (pred * val_div).astype(np.float32)
        raw_val_preds[q] = pred

    p10, p50, p90 = postprocess_quantiles(
        raw_val_preds[0.1], raw_val_preds[0.5], raw_val_preds[0.9]
    )

    pb10 = pinball_loss(y_val_raw, p10, 0.1)
    pb50 = pinball_loss(y_val_raw, p50, 0.5)
    pb90 = pinball_loss(y_val_raw, p90, 0.9)
    avg_pb = float((pb10 + pb50 + pb90) / 3.0)

    metrics = {
        "target_mode": target_mode,
        "pinball_p10": round(pb10, 6),
        "pinball_p50": round(pb50, 6),
        "pinball_p90": round(pb90, 6),
        "avg_pinball": round(avg_pb, 6),
        "val_wape": round(wape(y_val_raw, p50), 6),
        "val_coverage_p10_p90": round(p10_p90_coverage(y_val_raw, p10, p90), 6),
        "best_iterations": best_iters,
    }

    # Feature importance (gain) averaged across the 3 quantile models
    imp_df = pd.DataFrame({"feature": FEATURE_COLS})
    for q in QUANTILES:
        col_name = f"gain_q{int(q * 100)}"
        imp_df[col_name] = boosters[q].feature_importance(importance_type="gain")
    imp_df["gain_mean"] = imp_df[["gain_q10", "gain_q50", "gain_q90"]].mean(axis=1)
    imp_df = imp_df.sort_values("gain_mean", ascending=False).reset_index(drop=True)

    return {
        "boosters": boosters,
        "cat_categories": cat_categories,
        "val_preds": (p10, p50, p90),
        "metrics": metrics,
        "importance": imp_df,
    }


def predict_quantile_suite(
    boosters: dict[float, lgb.Booster],
    df: pd.DataFrame,
    target_mode: Literal["raw", "scaled"],
    cat_categories: dict[str, list[Any]],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generate post-processed (p10, p50, p90) predictions for a feature DataFrame."""
    X = prepare_feature_matrix(df, cat_categories)
    div = get_scale_divisor(df) if target_mode == "scaled" else np.ones(len(df), dtype=np.float32)

    raw_preds: dict[float, np.ndarray] = {}
    for q in QUANTILES:
        p = boosters[q].predict(X).astype(np.float32)
        if target_mode == "scaled":
            p = (p * div).astype(np.float32)
        raw_preds[q] = p

    return postprocess_quantiles(raw_preds[0.1], raw_preds[0.5], raw_preds[0.9])


def fit_conformal_calibration(
    val_df: pd.DataFrame,
    p10: np.ndarray,
    p90: np.ndarray,
    target_coverage: float = 0.80,
    min_family_rows: int = 200,
) -> dict[str, Any]:
    """Fit split-conformal quantile shifts on validation residuals (global + per-family)."""
    y = val_df["y"].to_numpy(dtype=np.float64)
    lo = np.asarray(p10, dtype=np.float64)
    hi = np.asarray(p90, dtype=np.float64)

    alpha_half = (1.0 - target_coverage) / 2.0
    q_level = 1.0 - alpha_half

    def _fit_pair(y_sub: np.ndarray, lo_sub: np.ndarray, hi_sub: np.ndarray) -> tuple[float, float]:
        n = len(y_sub)
        q_eff = min(1.0, float(np.ceil((n + 1) * q_level) / n))
        e_low = lo_sub - y_sub
        e_high = y_sub - hi_sub
        d_low = float(np.quantile(e_low, q_eff))
        d_high = float(np.quantile(e_high, q_eff))
        return d_low, d_high

    g_low, g_high = _fit_pair(y, lo, hi)
    by_family: dict[str, dict[str, float]] = {}
    if "family" in val_df.columns:
        for fam, idx in val_df.groupby("family").groups.items():
            pos = val_df.index.get_indexer(idx)
            if len(pos) >= min_family_rows:
                f_low, f_high = _fit_pair(y[pos], lo[pos], hi[pos])
                by_family[str(fam)] = {
                    "delta_low": round(f_low, 6),
                    "delta_high": round(f_high, 6),
                    "n_rows": int(len(pos)),
                }

    return {
        "target_coverage": target_coverage,
        "global": {"delta_low": round(g_low, 6), "delta_high": round(g_high, 6)},
        "by_family": by_family,
    }


def apply_conformal_calibration(
    df: pd.DataFrame,
    p10: np.ndarray,
    p50: np.ndarray,
    p90: np.ndarray,
    cal_params: dict[str, Any],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Apply split-conformal shifts to p10 and p90, then enforce ordering & >= 0."""
    g_low = float(cal_params["global"]["delta_low"])
    g_high = float(cal_params["global"]["delta_high"])
    by_family = cal_params.get("by_family", {})

    d_low = np.full(len(df), g_low, dtype=np.float32)
    d_high = np.full(len(df), g_high, dtype=np.float32)

    if "family" in df.columns and by_family:
        fams = df["family"].astype(str)
        for fam, vals in by_family.items():
            mask = (fams == fam).to_numpy()
            if np.any(mask):
                d_low[mask] = np.float32(vals["delta_low"])
                d_high[mask] = np.float32(vals["delta_high"])

    p10_cal = np.asarray(p10, dtype=np.float32) - d_low
    p90_cal = np.asarray(p90, dtype=np.float32) + d_high
    return postprocess_quantiles(p10_cal, np.asarray(p50, dtype=np.float32), p90_cal)


def save_quantile_suite(
    suite: dict[str, Any],
    comparison: dict[str, Any],
    models_dir: Path,
    figures_dir: Path,
) -> None:
    """Save LightGBM boosters, metadata JSON, gain importance CSV, and top-20 bar chart."""
    models_dir.mkdir(parents=True, exist_ok=True)
    figures_dir.mkdir(parents=True, exist_ok=True)

    for q, booster in suite["boosters"].items():
        model_path = models_dir / f"lgbm_q{int(q * 100)}.txt"
        booster.save_model(str(model_path))

    imp_df: pd.DataFrame = suite["importance"]
    imp_csv = models_dir / "feature_importance_gain.csv"
    imp_df.to_csv(imp_csv, index=False)

    # Top-20 gain bar chart
    top20 = imp_df.head(20).iloc[::-1]
    fig, ax = plt.subplots(figsize=(8, 6))
    ax.barh(top20["feature"], top20["gain_mean"], color="#2563eb")
    ax.set_title("LightGBM Quantile Models — Top 20 Features by Mean Gain")
    ax.set_xlabel("Mean Split Gain (P10 / P50 / P90)")
    fig.tight_layout()
    fig.savefig(figures_dir / "lgbm_feature_importance_gain.png", dpi=150)
    plt.close(fig)

    metadata = {
        "quantiles": list(QUANTILES),
        "feature_cols": FEATURE_COLS,
        "categorical_features": CATEGORICAL_FEATURES,
        "cat_categories": suite["cat_categories"],
        "chosen_target_mode": suite["metrics"]["target_mode"],
        "target_comparison": comparison,
        "validation_metrics": suite["metrics"],
    }
    meta_path = models_dir / "lgbm_metadata.json"
    meta_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")


def load_quantile_suite(models_dir: Path) -> tuple[dict[float, lgb.Booster], dict[str, Any]]:
    """Load saved LightGBM boosters and metadata JSON."""
    meta = json.loads((models_dir / "lgbm_metadata.json").read_text(encoding="utf-8"))
    boosters: dict[float, lgb.Booster] = {}
    for q in QUANTILES:
        model_path = models_dir / f"lgbm_q{int(q * 100)}.txt"
        boosters[q] = lgb.Booster(model_file=str(model_path))
    return boosters, meta
