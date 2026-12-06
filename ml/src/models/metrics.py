"""Forecast accuracy and quantile evaluation metrics."""

from __future__ import annotations

import numpy as np
import pandas as pd


def wape(y_true: np.ndarray | pd.Series, y_pred: np.ndarray | pd.Series) -> float:
    """Weighted Absolute Percentage Error: sum(|y - y_hat|) / sum(|y|)."""
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    denom = np.abs(yt).sum()
    if denom == 0.0:
        return float("nan")
    return float(np.abs(yt - yp).sum() / denom)


def mase(
    y_true: np.ndarray | pd.Series,
    y_pred: np.ndarray | pd.Series,
    scale: float | np.ndarray | pd.Series,
) -> float:
    """Mean Absolute Scaled Error: mean(|y - y_hat|) / scale (or mean(|y - y_hat| / scale))."""
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    abs_err = np.abs(yt - yp)

    if np.ndim(scale) == 0:
        s = float(scale)
        if s <= 0.0 or np.isnan(s):
            return float("nan")
        return float(abs_err.mean() / s)

    sc = np.asarray(scale, dtype=np.float64)
    valid = (sc > 0.0) & (~np.isnan(sc))
    if not np.any(valid):
        return float("nan")
    return float((abs_err[valid] / sc[valid]).mean())


def pinball_loss(
    y_true: np.ndarray | pd.Series,
    y_pred: np.ndarray | pd.Series,
    q: float,
) -> float:
    """Mean pinball (quantile) loss for quantile q in (0, 1)."""
    if not 0.0 < q < 1.0:
        raise ValueError(f"Quantile q must be in (0, 1), got {q}")
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    diff = yt - yp
    loss = np.maximum(q * diff, (q - 1.0) * diff)
    return float(loss.mean())


def p10_p90_coverage(
    y_true: np.ndarray | pd.Series,
    p10: np.ndarray | pd.Series,
    p90: np.ndarray | pd.Series,
) -> float:
    """Empirical coverage of the [p10, p90] prediction interval."""
    yt = np.asarray(y_true, dtype=np.float64)
    lo = np.asarray(p10, dtype=np.float64)
    hi = np.asarray(p90, dtype=np.float64)
    return float(np.mean((yt >= lo) & (yt <= hi)))


def compute_series_mase_scales(train_df: pd.DataFrame, m: int = 7) -> pd.Series:
    """Compute per-series in-sample seasonal-naive MAE (m=7) on open train days.

    Series with zero or NaN scale (e.g., constant zero sales in train) are dropped
    during panel construction and also guarded against division by zero in `mase`
    and `evaluate_predictions`.

    Returns a Series indexed by (store_nbr, item_nbr) with the MAE scale.
    """
    df = train_df[["store_nbr", "item_nbr", "date", "unit_sales", "is_store_closed"]].copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["store_nbr", "item_nbr", "date"])

    # Mask closed days so pairs involving a closed day are excluded
    open_sales = df["unit_sales"].where(df["is_store_closed"] == 0)
    df["open_sales"] = open_sales
    df["lag_sales"] = df.groupby(["store_nbr", "item_nbr"])["open_sales"].shift(m)
    df["abs_diff"] = (df["open_sales"] - df["lag_sales"]).abs()

    scales = df.groupby(["store_nbr", "item_nbr"])["abs_diff"].mean()
    scales.name = "mase_scale"
    return scales


def evaluate_predictions(
    df: pd.DataFrame,
    scales: pd.Series,
    y_col: str = "unit_sales",
    pred_col: str = "y_pred",
) -> pd.DataFrame:
    """Compute overall and per-family WAPE and MASE for open target rows.

    Series with `mase_scale <= 0` or `NaN` are excluded from the mean MASE
    calculation so MASE never divides by zero.

    Returns a DataFrame with columns: scope, wape, mase, n_rows, n_series.
    """
    eval_df = df[df["is_store_closed"] == 0].copy()
    eval_df = eval_df.merge(
        scales.reset_index(),
        on=["store_nbr", "item_nbr"],
        how="left",
    )

    def _agg(sub: pd.DataFrame, scope_name: str) -> dict[str, object]:
        overall_wape = wape(sub[y_col], sub[pred_col])
        # Average per-series MASE across series with positive scale
        series_mae = (
            sub.assign(abs_err=(sub[y_col] - sub[pred_col]).abs())
            .groupby(["store_nbr", "item_nbr"], as_index=False)
            .agg(mae=("abs_err", "mean"), mase_scale=("mase_scale", "first"))
        )
        valid_series = series_mae[(series_mae["mase_scale"] > 0) & series_mae["mase_scale"].notna()]
        overall_mase = (
            float((valid_series["mae"] / valid_series["mase_scale"]).mean())
            if len(valid_series) > 0
            else float("nan")
        )
        return {
            "scope": scope_name,
            "wape": round(overall_wape, 6),
            "mase": round(overall_mase, 6),
            "n_rows": int(len(sub)),
            "n_series": int(sub[["store_nbr", "item_nbr"]].drop_duplicates().shape[0]),
        }

    rows = [_agg(eval_df, "OVERALL")]
    for family, grp in eval_df.groupby("family"):
        rows.append(_agg(grp, str(family)))

    return pd.DataFrame(rows)
