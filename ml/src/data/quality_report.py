"""Compute and save data quality metrics for the processed daily panel."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import pandas as pd


def compute_quality_report(
    panel: pd.DataFrame,
    negative_stats: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute data quality and intermittency summary from the panel DataFrame."""
    total_rows = int(len(panel))
    num_series = int(panel[["store_nbr", "item_nbr"]].drop_duplicates().shape[0])

    open_mask = panel["is_store_closed"] == 0
    open_rows = panel[open_mask]
    open_count = int(len(open_rows))

    filled_zero_count = int(open_rows["is_filled_zero"].sum())
    filled_zero_share = float(filled_zero_count / open_count) if open_count > 0 else 0.0

    # Store closed days
    closed_df = (
        panel[panel["is_store_closed"] == 1][["store_nbr", "date"]]
        .drop_duplicates()
        .sort_values(["store_nbr", "date"])
    )
    closed_days_by_store: dict[str, list[str]] = {}
    for store_nbr, grp in closed_df.groupby("store_nbr"):
        closed_days_by_store[str(int(store_nbr))] = (
            pd.to_datetime(grp["date"]).dt.strftime("%Y-%m-%d").tolist()
        )

    # Per-family counts (series and open rows)
    series_family = panel[["store_nbr", "item_nbr", "family"]].drop_duplicates()
    family_series_counts = (
        series_family.groupby("family").size().sort_values(ascending=False).to_dict()
    )
    family_row_counts = (
        panel.groupby("family").size().sort_values(ascending=False).to_dict()
    )

    # Intermittency: share of zero-sales days per series (on open days), summarized by family
    series_zero_share = (
        open_rows.assign(is_zero=(open_rows["unit_sales"] == 0).astype(float))
        .groupby(["store_nbr", "item_nbr", "family"], as_index=False)["is_zero"]
        .mean()
    )
    intermittency_by_family: dict[str, dict[str, float]] = {}
    for family, grp in series_zero_share.groupby("family"):
        intermittency_by_family[str(family)] = {
            "mean_zero_share": round(float(grp["is_zero"].mean()), 4),
            "median_zero_share": round(float(grp["is_zero"].median()), 4),
            "min_zero_share": round(float(grp["is_zero"].min()), 4),
            "max_zero_share": round(float(grp["is_zero"].max()), 4),
        }

    report: dict[str, Any] = {
        "num_rows": total_rows,
        "num_open_rows": open_count,
        "num_closed_rows": int(total_rows - open_count),
        "num_series": num_series,
        "filled_zero_days_count": filled_zero_count,
        "filled_zero_days_share_of_open": round(filled_zero_share, 6),
        "store_closed_days": closed_days_by_store,
        "family_series_counts": {str(k): int(v) for k, v in family_series_counts.items()},
        "family_row_counts": {str(k): int(v) for k, v in family_row_counts.items()},
        "intermittency_by_family": intermittency_by_family,
    }
    if negative_stats:
        report["negative_unit_sales_count"] = int(negative_stats["negative_unit_sales_count"])
        report["negative_unit_sales_share"] = round(
            float(negative_stats["negative_unit_sales_share"]), 6
        )

    return report


def save_quality_report(report: dict[str, Any], out_path: Path) -> None:
    """Save quality report JSON and print a concise summary."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("=== Data Quality Summary ===")
    print(f"Rows: {report['num_rows']:,} (open: {report['num_open_rows']:,}, closed: {report['num_closed_rows']:,})")
    print(f"Series (store x item): {report['num_series']}")
    print(
        f"Filled zero days (of open): {report['filled_zero_days_count']:,} "
        f"({report['filled_zero_days_share_of_open']:.2%})"
    )
    print(f"Store closed days: {report['store_closed_days']}")
    print("Per-family series counts & mean zero-sales share:")
    for fam, cnt in report["family_series_counts"].items():
        inter = report["intermittency_by_family"][fam]
        print(
            f"  - {fam}: {cnt} series | mean zero share={inter['mean_zero_share']:.2%} "
            f"(median={inter['median_zero_share']:.2%})"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate data quality report.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--out-path", type=Path, default=Path("artifacts/metrics/data_quality.json"))
    args = parser.parse_args()

    panel = pd.read_parquet(args.panel_path)
    report = compute_quality_report(panel)
    save_quality_report(report, args.out_path)


if __name__ == "__main__":
    main()
