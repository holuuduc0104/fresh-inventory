"""Build a direct multi-horizon (h=1..7) supervised feature table without leakage."""

from __future__ import annotations

import argparse
import gc
from pathlib import Path

import numpy as np
import pandas as pd

from src.data.split import (
    HORIZON_DAYS,
    TEST_END,
    TEST_START,
    TRAIN_END,
    VAL_END,
    VAL_START,
    get_rolling_origins,
)

HOLIDAY_PRIORITY = {
    "Holiday": 1,
    "Transfer": 2,
    "Bridge": 3,
    "Additional": 4,
    "Event": 5,
}


def build_holiday_features(
    stores_df: pd.DataFrame,
    holidays_df: pd.DataFrame,
    dates: pd.DatetimeIndex,
) -> pd.DataFrame:
    """Match Favorita holidays to each store and date.

    Rules:
    - Rows with transferred == True are NOT holidays on that date.
    - Rows with type == 'Work Day' are normal working days (not holidays).
    - Rows with type == 'Transfer' ARE holidays on their date.
    - National applies to all stores; Regional matches state; Local matches city.
    """
    hol = holidays_df.copy()
    hol["date"] = pd.to_datetime(hol["date"])

    # Normalize transferred flag
    transferred = (
        hol["transferred"]
        .astype(str)
        .str.strip()
        .str.lower()
        .isin(["true", "1", "yes"])
    )
    hol = hol[~transferred & (hol["type"] != "Work Day")].copy()
    hol = hol[hol["date"].isin(dates)]

    stores = stores_df[["store_nbr", "city", "state"]].drop_duplicates().copy()
    stores["store_nbr"] = stores["store_nbr"].astype("int16")

    matched_frames: list[pd.DataFrame] = []

    nat = hol[hol["locale"] == "National"][["date", "type"]]
    if len(nat) > 0:
        nat_cross = stores[["store_nbr"]].merge(nat, how="cross")
        matched_frames.append(nat_cross)

    reg = hol[hol["locale"] == "Regional"][["date", "type", "locale_name"]]
    if len(reg) > 0:
        reg_m = stores[["store_nbr", "state"]].merge(
            reg, left_on="state", right_on="locale_name", how="inner"
        )[["store_nbr", "date", "type"]]
        matched_frames.append(reg_m)

    loc = hol[hol["locale"] == "Local"][["date", "type", "locale_name"]]
    if len(loc) > 0:
        loc_m = stores[["store_nbr", "city"]].merge(
            loc, left_on="city", right_on="locale_name", how="inner"
        )[["store_nbr", "date", "type"]]
        matched_frames.append(loc_m)

    grid = pd.MultiIndex.from_product(
        [stores["store_nbr"].unique(), pd.DatetimeIndex(dates)],
        names=["store_nbr", "date"],
    ).to_frame(index=False)

    if matched_frames:
        all_h = pd.concat(matched_frames, ignore_index=True)
        all_h["prio"] = all_h["type"].map(HOLIDAY_PRIORITY).fillna(99).astype("int8")
        all_h = (
            all_h.sort_values(["store_nbr", "date", "prio"])
            .drop_duplicates(subset=["store_nbr", "date"], keep="first")
            .rename(columns={"type": "holiday_type"})[["store_nbr", "date", "holiday_type"]]
        )
        all_h["is_holiday"] = np.int8(1)
        out = grid.merge(all_h, on=["store_nbr", "date"], how="left")
    else:
        out = grid
        out["holiday_type"] = "None"
        out["is_holiday"] = np.int8(0)

    out["is_holiday"] = out["is_holiday"].fillna(0).astype("int8")
    out["holiday_type"] = out["holiday_type"].fillna("None").astype(str)
    return out


def add_calendar_features(dates: pd.Series) -> pd.DataFrame:
    """Compute target-date calendar and Favorita payday features."""
    dt = pd.to_datetime(dates)
    day = dt.dt.day.astype("int8")
    is_month_end = dt.dt.is_month_end
    is_payday = ((day == 15) | is_month_end).astype("int8")

    # Days since last payday (15th or end of previous month)
    days_since = np.where(
        is_payday == 1,
        0,
        np.where(day < 15, day, day - 15),
    ).astype("int8")

    return pd.DataFrame(
        {
            "dow": dt.dt.day_of_week.astype("int8"),
            "day": day,
            "month": dt.dt.month.astype("int8"),
            "weekofyear": dt.dt.isocalendar().week.astype("int8"),
            "is_payday": is_payday,
            "days_since_payday": days_since,
        },
        index=dates.index,
    )


def _compute_origin_features(
    panel: pd.DataFrame,
    oil_df: pd.DataFrame,
) -> pd.DataFrame:
    """Compute per-(store_nbr, item_nbr, origin_date) features using data <= origin_date."""
    df = panel[
        [
            "store_nbr",
            "item_nbr",
            "date",
            "unit_sales",
            "onpromotion",
            "is_store_closed",
            "transactions",
        ]
    ].copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["store_nbr", "item_nbr", "date"]).reset_index(drop=True)

    open_sales = df["unit_sales"].where(df["is_store_closed"] == 0).astype("float32")
    df["_open_sales"] = open_sales
    df["_is_zero_open"] = np.where(
        df["is_store_closed"] == 0,
        (df["unit_sales"] == 0).astype("float32"),
        np.nan,
    ).astype("float32")

    grp_sales = df.groupby(["store_nbr", "item_nbr"])["_open_sales"]
    origin = df[["store_nbr", "item_nbr", "date"]].rename(columns={"date": "origin_date"}).copy()

    # Sales lags relative to origin t
    for lag in (0, 1, 2, 6):
        origin[f"sales_lag_{lag}"] = (
            (df["_open_sales"] if lag == 0 else grp_sales.shift(lag))
            .astype("float32")
        )

    # Rolling stats ending at t over open days
    for win in (7, 14, 28):
        rolled = grp_sales.rolling(window=win, min_periods=1)
        origin[f"roll_mean_{win}"] = rolled.mean().reset_index(level=[0, 1], drop=True).astype("float32")
        origin[f"roll_std_{win}"] = (
            rolled.std().reset_index(level=[0, 1], drop=True).fillna(0.0).astype("float32")
        )
        origin[f"roll_max_{win}"] = rolled.max().reset_index(level=[0, 1], drop=True).astype("float32")

    origin["zero_share_28"] = (
        df.groupby(["store_nbr", "item_nbr"])["_is_zero_open"]
        .rolling(window=28, min_periods=1)
        .mean()
        .reset_index(level=[0, 1], drop=True)
        .astype("float32")
    )
    origin["series_scale"] = origin["roll_mean_28"].astype("float32")

    # Promo count over last 7 days up to t
    origin["promo_count_7"] = (
        df.groupby(["store_nbr", "item_nbr"])["onpromotion"]
        .rolling(window=7, min_periods=1)
        .sum()
        .reset_index(level=[0, 1], drop=True)
        .astype("float32")
    )

    # Lagged store traffic: 7-day rolling mean of open-day store transactions ending at t
    store_tx = (
        df[["store_nbr", "date", "transactions", "is_store_closed"]]
        .drop_duplicates(subset=["store_nbr", "date"])
        .sort_values(["store_nbr", "date"])
        .copy()
    )
    store_tx["_open_tx"] = store_tx["transactions"].where(store_tx["is_store_closed"] == 0).astype("float32")
    store_tx["store_tx_mean_7"] = (
        store_tx.groupby("store_nbr")["_open_tx"]
        .rolling(window=7, min_periods=1)
        .mean()
        .reset_index(level=0, drop=True)
        .astype("float32")
    )
    origin = origin.merge(
        store_tx[["store_nbr", "date", "store_tx_mean_7"]].rename(columns={"date": "origin_date"}),
        on=["store_nbr", "origin_date"],
        how="left",
    )

    # Oil price at origin t (forward-filled across missing days/weekends)
    oil = oil_df[["date", "dcoilwtico"]].copy()
    oil["date"] = pd.to_datetime(oil["date"])
    full_oil_dates = pd.date_range(
        start=min(oil["date"].min(), origin["origin_date"].min()),
        end=max(oil["date"].max(), origin["origin_date"].max()),
        freq="D",
    )
    oil = (
        oil.drop_duplicates(subset=["date"])
        .set_index("date")
        .reindex(full_oil_dates)
        .ffill()
        .bfill()
        .reset_index()
        .rename(columns={"index": "origin_date", "dcoilwtico": "oil_lag_0"})
    )
    oil["oil_lag_0"] = oil["oil_lag_0"].astype("float32")
    origin = origin.merge(oil, on="origin_date", how="left")

    return origin


def _compute_target_features(
    panel: pd.DataFrame,
    holidays_df: pd.DataFrame,
    stores_df: pd.DataFrame,
) -> pd.DataFrame:
    """Compute per-(store_nbr, item_nbr, target_date) features and target y."""
    df = panel[
        [
            "store_nbr",
            "item_nbr",
            "date",
            "unit_sales",
            "onpromotion",
            "is_store_closed",
            "family",
            "class",
            "cluster",
            "type",
        ]
    ].copy()
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["store_nbr", "item_nbr", "date"]).reset_index(drop=True)

    open_sales = df["unit_sales"].where(df["is_store_closed"] == 0).astype("float32")
    df["_open_sales"] = open_sales
    grp = df.groupby(["store_nbr", "item_nbr"])["_open_sales"]

    # Same-weekday history relative to target_date (all <= origin_date when h <= 7)
    for lag in (7, 14, 21, 28):
        df[f"sw_lag_{lag}"] = grp.shift(lag).astype("float32")
    sw_cols = [f"sw_lag_{lag}" for lag in (7, 14, 21, 28)]
    df["sw_lag_mean"] = np.nanmean(df[sw_cols].to_numpy(dtype=np.float32), axis=1).astype("float32")

    # Target calendar
    cal = add_calendar_features(df["date"])
    df = pd.concat([df, cal], axis=1)

    # Target holiday matched by store
    unique_dates = pd.DatetimeIndex(df["date"].unique()).sort_values()
    hol_grid = build_holiday_features(stores_df, holidays_df, unique_dates)
    df = df.merge(hol_grid, on=["store_nbr", "date"], how="left")

    df = df.rename(
        columns={
            "date": "target_date",
            "unit_sales": "y",
            "onpromotion": "target_onpromotion",
        }
    )
    df["y"] = df["y"].astype("float32")
    df["target_onpromotion"] = df["target_onpromotion"].astype("int8")
    df = df.drop(columns=["_open_sales"])
    return df


def build_feature_table(
    panel: pd.DataFrame,
    holidays_df: pd.DataFrame,
    oil_df: pd.DataFrame,
    stores_df: pd.DataFrame | None = None,
    train_end: str = TRAIN_END,
    val_start: str = VAL_START,
    val_end: str = VAL_END,
    test_start: str = TEST_START,
    test_end: str = TEST_END,
    horizons: int = HORIZON_DAYS,
) -> pd.DataFrame:
    """Build direct multi-horizon supervised table across train, validation, and test splits."""
    if stores_df is None:
        req_cols = ["store_nbr", "city", "state", "type", "cluster"]
        missing = [c for c in req_cols if c not in panel.columns]
        if missing:
            raise ValueError(f"stores_df is None and panel is missing columns: {missing}")
        stores_df = panel[req_cols].drop_duplicates().copy()

    origin_feats = _compute_origin_features(panel, oil_df)
    target_feats = _compute_target_features(panel, holidays_df, stores_df)

    # Skip closed target days
    target_open = target_feats[target_feats["is_store_closed"] == 0].drop(columns=["is_store_closed"])

    train_end_ts = pd.Timestamp(train_end)
    val_windows = get_rolling_origins(val_start, val_end, horizon=horizons)
    test_windows = get_rolling_origins(test_start, test_end, horizon=horizons)
    val_origins = {w.origin for w in val_windows}
    test_origins = {w.origin for w in test_windows}
    val_start_ts, val_end_ts = pd.Timestamp(val_start), pd.Timestamp(val_end)
    test_start_ts, test_end_ts = pd.Timestamp(test_start), pd.Timestamp(test_end)

    horizon_frames: list[pd.DataFrame] = []
    for h in range(1, horizons + 1):
        t_h = target_open.copy()
        t_h["origin_date"] = t_h["target_date"] - pd.Timedelta(days=h)
        t_h["horizon"] = np.int8(h)

        # Keep only valid split rows before merging origin_feats to save memory
        is_train = t_h["target_date"] <= train_end_ts
        is_val = (
            t_h["origin_date"].isin(val_origins)
            & (t_h["target_date"] >= val_start_ts)
            & (t_h["target_date"] <= val_end_ts)
        )
        is_test = (
            t_h["origin_date"].isin(test_origins)
            & (t_h["target_date"] >= test_start_ts)
            & (t_h["target_date"] <= test_end_ts)
        )
        keep_mask = is_train | is_val | is_test
        t_h = t_h[keep_mask].copy()

        split_col = np.where(
            t_h["target_date"] <= train_end_ts,
            "train",
            np.where(t_h["origin_date"].isin(val_origins), "validation", "test"),
        )
        t_h["split"] = split_col

        merged = t_h.merge(
            origin_feats,
            on=["store_nbr", "item_nbr", "origin_date"],
            how="inner",
        )
        horizon_frames.append(merged)

    del origin_feats, target_feats, target_open
    gc.collect()

    features = pd.concat(horizon_frames, ignore_index=True)
    del horizon_frames
    gc.collect()

    features = features.sort_values(
        ["split", "origin_date", "horizon", "store_nbr", "item_nbr"]
    ).reset_index(drop=True)
    return features


def build_daily_origin_features(
    panel: pd.DataFrame,
    holidays_df: pd.DataFrame,
    oil_df: pd.DataFrame,
    stores_df: pd.DataFrame | None = None,
    origin_start: str = "2017-07-18",
    origin_end: str = "2017-08-14",
    max_target_date: str = "2017-08-15",
    horizons: int = HORIZON_DAYS,
) -> pd.DataFrame:
    """Build multi-horizon features for every daily origin in [origin_start, origin_end].

    Skips rows where the target date is store-closed or exceeds `max_target_date`.
    """
    if stores_df is None:
        req_cols = ["store_nbr", "city", "state", "type", "cluster"]
        missing = [c for c in req_cols if c not in panel.columns]
        if missing:
            raise ValueError(f"stores_df is None and panel is missing columns: {missing}")
        stores_df = panel[req_cols].drop_duplicates().copy()

    origin_feats = _compute_origin_features(panel, oil_df)
    target_feats = _compute_target_features(panel, holidays_df, stores_df)
    target_open = target_feats[target_feats["is_store_closed"] == 0].drop(columns=["is_store_closed"])

    o_start = pd.Timestamp(origin_start)
    o_end = pd.Timestamp(origin_end)
    t_max = pd.Timestamp(max_target_date)

    # Filter origin_feats to [origin_start, origin_end] before merging
    origin_sub = origin_feats[
        (origin_feats["origin_date"] >= o_start) & (origin_feats["origin_date"] <= o_end)
    ].copy()
    target_sub = target_open[target_open["target_date"] <= t_max].copy()

    horizon_frames: list[pd.DataFrame] = []
    for h in range(1, horizons + 1):
        t_h = target_sub.copy()
        t_h["origin_date"] = t_h["target_date"] - pd.Timedelta(days=h)
        t_h = t_h[(t_h["origin_date"] >= o_start) & (t_h["origin_date"] <= o_end)].copy()
        if len(t_h) == 0:
            continue
        t_h["horizon"] = np.int8(h)
        merged = t_h.merge(
            origin_sub,
            on=["store_nbr", "item_nbr", "origin_date"],
            how="inner",
        )
        horizon_frames.append(merged)

    del origin_feats, target_feats, target_open, origin_sub, target_sub
    gc.collect()

    out = pd.concat(horizon_frames, ignore_index=True)
    del horizon_frames
    gc.collect()

    return out.sort_values(
        ["origin_date", "horizon", "store_nbr", "item_nbr"]
    ).reset_index(drop=True)


def assert_no_leakage(
    features_df: pd.DataFrame,
    panel_df: pd.DataFrame,
    n_samples: int = 100,
    seed: int = 42,
) -> None:
    """Verify target alignment and strictly causal origin-time feature computation."""
    panel = panel_df.copy()
    panel["date"] = pd.to_datetime(panel["date"])
    panel = panel.sort_values(["store_nbr", "item_nbr", "date"])

    sample_n = min(n_samples, len(features_df))
    sampled = features_df.sample(n=sample_n, random_state=seed)

    for _, row in sampled.iterrows():
        s = int(row["store_nbr"])
        i = int(row["item_nbr"])
        origin = pd.Timestamp(row["origin_date"])
        target = pd.Timestamp(row["target_date"])
        h = int(row["horizon"])

        assert 1 <= h <= 7, f"Invalid horizon {h}"
        assert target == origin + pd.Timedelta(days=h), "Target date != origin + h"
        assert target - pd.Timedelta(days=7) <= origin, "Same-weekday lag would exceed origin"

        # Verify target y & open status
        t_row = panel[
            (panel["store_nbr"] == s)
            & (panel["item_nbr"] == i)
            & (panel["date"] == target)
        ].iloc[0]
        assert int(t_row["is_store_closed"]) == 0, "Closed target day leaked into features"
        assert np.isclose(float(row["y"]), float(t_row["unit_sales"]), atol=1e-5)

        # Recompute causal series history strictly <= origin
        hist = panel[
            (panel["store_nbr"] == s)
            & (panel["item_nbr"] == i)
            & (panel["date"] <= origin)
        ].sort_values("date")
        open_vals = hist["unit_sales"].where(hist["is_store_closed"] == 0)

        assert np.isclose(float(row["sales_lag_0"]), float(open_vals.iloc[-1]), equal_nan=True, atol=1e-5)
        if len(open_vals) >= 2:
            assert np.isclose(float(row["sales_lag_1"]), float(open_vals.iloc[-2]), equal_nan=True, atol=1e-5)
        if len(open_vals) >= 7:
            assert np.isclose(float(row["sales_lag_6"]), float(open_vals.iloc[-7]), equal_nan=True, atol=1e-5)

        # Same-weekday lag at target - 7d (<= origin)
        sw7_date = target - pd.Timedelta(days=7)
        sw7_match = hist.loc[hist["date"] == sw7_date, "unit_sales"]
        sw7_closed = hist.loc[hist["date"] == sw7_date, "is_store_closed"]
        if len(sw7_match) == 1 and int(sw7_closed.iloc[0]) == 0:
            assert np.isclose(float(row["sw_lag_7"]), float(sw7_match.iloc[0]), atol=1e-5)

        # Rolling 7 & 28 means strictly <= origin
        tail7 = open_vals.iloc[-7:].dropna()
        if len(tail7) > 0:
            assert np.isclose(float(row["roll_mean_7"]), float(tail7.mean()), atol=1e-4)

        tail28 = open_vals.iloc[-28:].dropna()
        if len(tail28) > 0:
            assert np.isclose(float(row["roll_mean_28"]), float(tail28.mean()), atol=1e-4)
            assert np.isclose(float(row["zero_share_28"]), float((tail28 == 0).mean()), atol=1e-5)

        promo7 = hist["onpromotion"].iloc[-7:].sum()
        assert np.isclose(float(row["promo_count_7"]), float(promo7), atol=1e-5)

        # Store transactions lagged <= origin
        tx_hist = (
            panel[(panel["store_nbr"] == s) & (panel["date"] <= origin)]
            .drop_duplicates(subset=["date"])
            .sort_values("date")
        )
        open_tx = tx_hist["transactions"].where(tx_hist["is_store_closed"] == 0).iloc[-7:].dropna()
        if len(open_tx) > 0:
            assert np.isclose(float(row["store_tx_mean_7"]), float(open_tx.mean()), atol=1e-3)


def load_and_build_features(
    panel_path: Path = Path("data/processed/panel.parquet"),
    interim_dir: Path = Path("data/interim"),
    out_path: Path = Path("data/processed/features.parquet"),
) -> pd.DataFrame:
    """Load panel + interim metadata, build features, run leakage check, and save parquet."""
    panel = pd.read_parquet(panel_path)
    holidays_df = pd.read_csv(interim_dir / "holidays_events.csv")
    oil_df = pd.read_csv(interim_dir / "oil.csv")
    stores_df = pd.read_csv(interim_dir / "stores_small.csv")

    features = build_feature_table(
        panel=panel,
        holidays_df=holidays_df,
        oil_df=oil_df,
        stores_df=stores_df,
    )
    assert_no_leakage(features, panel, n_samples=100, seed=42)
    print("Leakage check passed on 100 sampled rows.")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    features.to_parquet(out_path, index=False)
    print(
        f"Saved features: {len(features):,} rows "
        f"(train={(features['split']=='train').sum():,}, "
        f"val={(features['split']=='validation').sum():,}, "
        f"test={(features['split']=='test').sum():,}) -> {out_path}"
    )
    return features


def main() -> None:
    parser = argparse.ArgumentParser(description="Build multi-horizon supervised feature table.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--interim-dir", type=Path, default=Path("data/interim"))
    parser.add_argument("--out-path", type=Path, default=Path("data/processed/features.parquet"))
    args = parser.parse_args()

    load_and_build_features(
        panel_path=args.panel_path,
        interim_dir=args.interim_dir,
        out_path=args.out_path,
    )


if __name__ == "__main__":
    main()
