"""Build a complete daily (store_nbr x item_nbr x date) panel from interim CSVs."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.data.split import TRAIN_END

DEFAULT_START_DATE = "2016-08-16"
DEFAULT_END_DATE = "2017-08-15"


def _normalize_onpromotion(series: pd.Series) -> pd.Series:
    """Convert mixed-type onpromotion values to int8 (0 or 1)."""
    mapping = {
        True: 1,
        False: 0,
        "True": 1,
        "False": 0,
        "true": 1,
        "false": 0,
        "1": 1,
        "0": 0,
        1: 1,
        0: 0,
    }
    mapped = series.map(mapping)
    # Fallback for any numeric non-null values not in mapping
    numeric = pd.to_numeric(series, errors="coerce")
    result = mapped.fillna(numeric).fillna(0)
    return (result > 0).astype("int8")


def build_panel(
    train_df: pd.DataFrame,
    items_df: pd.DataFrame,
    stores_df: pd.DataFrame,
    transactions_df: pd.DataFrame,
    start_date: str = DEFAULT_START_DATE,
    end_date: str = DEFAULT_END_DATE,
    drop_zero_train_end: str | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Build a complete daily panel for all store x item x date combinations.

    Args:
        train_df: Filtered sales rows with date, store_nbr, item_nbr, unit_sales, onpromotion.
        items_df: Item metadata with item_nbr, family, class, perishable.
        stores_df: Store metadata with store_nbr, city, (optional state), type, cluster.
        transactions_df: Daily store transactions with date, store_nbr, transactions.
        start_date: Inclusive panel start date (YYYY-MM-DD).
        end_date: Inclusive panel end date (YYYY-MM-DD).
        drop_zero_train_end: If provided, drop series whose total open-day sales for
            date <= drop_zero_train_end equal zero (prevents zero MASE scale).

    Returns:
        Tuple of (panel DataFrame, summary stats dict with negative sales count/share).
    """
    train = train_df.copy()
    train["date"] = pd.to_datetime(train["date"])

    raw_row_count = int(len(train))
    neg_mask = train["unit_sales"] < 0
    negative_count = int(neg_mask.sum())
    negative_share = float(negative_count / raw_row_count) if raw_row_count > 0 else 0.0

    train["unit_sales"] = train["unit_sales"].clip(lower=0.0).astype("float32")
    train["onpromotion"] = _normalize_onpromotion(train["onpromotion"])

    # Aggregate in case any duplicate (date, store_nbr, item_nbr) rows exist
    train_agg = (
        train.groupby(["store_nbr", "item_nbr", "date"], as_index=False)
        .agg({"unit_sales": "sum", "onpromotion": "max"})
    )
    train_agg["was_present"] = np.int8(1)

    # Identify store-open days: a store is closed on a date if it has NO rows at all
    open_store_dates = (
        train_agg[["store_nbr", "date"]]
        .drop_duplicates()
        .assign(is_store_open=np.int8(1))
    )

    stores_unique = np.sort(stores_df["store_nbr"].unique())
    items_unique = np.sort(items_df["item_nbr"].unique())
    dates_range = pd.date_range(start=start_date, end=end_date, freq="D")

    full_index = pd.MultiIndex.from_product(
        [stores_unique, items_unique, dates_range],
        names=["store_nbr", "item_nbr", "date"],
    )
    panel = full_index.to_frame(index=False)
    panel["store_nbr"] = panel["store_nbr"].astype("int16")
    panel["item_nbr"] = panel["item_nbr"].astype("int32")

    train_agg["store_nbr"] = train_agg["store_nbr"].astype("int16")
    train_agg["item_nbr"] = train_agg["item_nbr"].astype("int32")
    open_store_dates["store_nbr"] = open_store_dates["store_nbr"].astype("int16")

    panel = panel.merge(
        train_agg,
        on=["store_nbr", "item_nbr", "date"],
        how="left",
    )
    panel = panel.merge(
        open_store_dates,
        on=["store_nbr", "date"],
        how="left",
    )

    panel["is_store_closed"] = (panel["is_store_open"].fillna(0) == 0).astype("int8")
    panel["is_filled_zero"] = (
        (panel["was_present"].fillna(0) == 0) & (panel["is_store_closed"] == 0)
    ).astype("int8")
    panel = panel.drop(columns=["is_store_open", "was_present"])

    panel["unit_sales"] = panel["unit_sales"].fillna(0.0).astype("float32")
    panel["onpromotion"] = panel["onpromotion"].fillna(0).astype("int8")

    # Join item metadata
    items_cols = items_df[["item_nbr", "family", "class", "perishable"]].copy()
    items_cols["item_nbr"] = items_cols["item_nbr"].astype("int32")
    items_cols["class"] = items_cols["class"].astype("int32")
    items_cols["perishable"] = items_cols["perishable"].astype("int8")
    panel = panel.merge(items_cols, on="item_nbr", how="left")

    # Join store metadata
    store_meta_cols = ["store_nbr", "city", "type", "cluster"]
    if "state" in stores_df.columns:
        store_meta_cols.append("state")
    stores_cols = stores_df[store_meta_cols].copy()
    stores_cols["store_nbr"] = stores_cols["store_nbr"].astype("int16")
    stores_cols["cluster"] = stores_cols["cluster"].astype("int16")
    panel = panel.merge(stores_cols, on="store_nbr", how="left")

    # Join store daily transactions
    tx = transactions_df[["date", "store_nbr", "transactions"]].copy()
    tx["date"] = pd.to_datetime(tx["date"])
    tx["store_nbr"] = tx["store_nbr"].astype("int16")
    panel = panel.merge(tx, on=["store_nbr", "date"], how="left")
    panel["transactions"] = panel["transactions"].fillna(0).astype("int32")

    # Identify all-zero series overall and (optionally) in train period
    open_panel = panel[panel["is_store_closed"] == 0]
    overall_sums = open_panel.groupby(["store_nbr", "item_nbr"])["unit_sales"].sum()
    all_zero_overall = [
        (int(s), int(i)) for s, i in overall_sums[overall_sums == 0].index.tolist()
    ]

    dropped_zero_train: list[tuple[int, int]] = []
    if drop_zero_train_end is not None:
        train_open = open_panel[open_panel["date"] <= pd.Timestamp(drop_zero_train_end)]
        train_sums = train_open.groupby(["store_nbr", "item_nbr"])["unit_sales"].sum()
        zero_train_idx = train_sums[train_sums == 0].index
        dropped_zero_train = [(int(s), int(i)) for s, i in zero_train_idx.tolist()]
        if dropped_zero_train:
            drop_df = pd.DataFrame(dropped_zero_train, columns=["store_nbr", "item_nbr"])
            drop_df["_drop"] = True
            panel = panel.merge(drop_df, on=["store_nbr", "item_nbr"], how="left")
            panel = panel[panel["_drop"].isna()].drop(columns=["_drop"])

    panel = panel.sort_values(["store_nbr", "item_nbr", "date"]).reset_index(drop=True)

    series_fam = panel[["store_nbr", "item_nbr", "family"]].drop_duplicates()
    family_series_counts = {
        str(k): int(v)
        for k, v in series_fam.groupby("family").size().sort_values(ascending=False).items()
    }

    stats = {
        "raw_row_count": raw_row_count,
        "negative_unit_sales_count": negative_count,
        "negative_unit_sales_share": negative_share,
        "all_zero_overall_series": all_zero_overall,
        "dropped_zero_train_series": dropped_zero_train,
        "remaining_series_count": int(len(series_fam)),
        "family_series_counts": family_series_counts,
    }
    return panel, stats


def load_and_build_panel(
    interim_dir: Path,
    out_path: Path,
    start_date: str = DEFAULT_START_DATE,
    end_date: str = DEFAULT_END_DATE,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Load interim CSVs, build the daily panel, and save to parquet."""
    train_df = pd.read_csv(
        interim_dir / "train_small.csv",
        low_memory=False,
    )
    items_df = pd.read_csv(interim_dir / "items_small.csv")
    stores_df = pd.read_csv(interim_dir / "stores_small.csv")
    transactions_df = pd.read_csv(interim_dir / "transactions_small.csv")

    panel, stats = build_panel(
        train_df=train_df,
        items_df=items_df,
        stores_df=stores_df,
        transactions_df=transactions_df,
        start_date=start_date,
        end_date=end_date,
        drop_zero_train_end=TRAIN_END,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    panel.to_parquet(out_path, index=False)

    print(
        f"Saved panel: {len(panel):,} rows, "
        f"{stats['remaining_series_count']} series -> {out_path}"
    )
    print(f"All-zero overall series: {stats['all_zero_overall_series']}")
    print(f"Dropped all-zero-in-train series (<= {TRAIN_END}): {stats['dropped_zero_train_series']}")
    print(f"Per-family series counts after drop: {stats['family_series_counts']}")
    print(
        f"Negative unit_sales clipped to 0: {stats['negative_unit_sales_count']} "
        f"({stats['negative_unit_sales_share']:.4%})"
    )
    return panel, stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Build daily store-item-date panel.")
    parser.add_argument("--interim-dir", type=Path, default=Path("data/interim"))
    parser.add_argument("--out-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--start-date", default=DEFAULT_START_DATE)
    parser.add_argument("--end-date", default=DEFAULT_END_DATE)
    args = parser.parse_args()

    load_and_build_panel(
        interim_dir=args.interim_dir,
        out_path=args.out_path,
        start_date=args.start_date,
        end_date=args.end_date,
    )


if __name__ == "__main__":
    main()
