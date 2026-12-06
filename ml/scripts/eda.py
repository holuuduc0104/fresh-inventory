"""Generate exploratory data analysis figures from the processed daily panel."""

from __future__ import annotations

import argparse
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd


def generate_eda_figures(panel_path: Path, out_dir: Path) -> list[Path]:
    """Generate and save 5 EDA PNG figures to `out_dir`."""
    out_dir.mkdir(parents=True, exist_ok=True)
    panel = pd.read_parquet(panel_path)
    panel["date"] = pd.to_datetime(panel["date"])

    open_df = panel[panel["is_store_closed"] == 0].copy()
    saved: list[Path] = []

    # 1. Average sales by weekday
    weekday_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    open_df["weekday"] = open_df["date"].dt.dayofweek
    wk_avg = open_df.groupby("weekday")["unit_sales"].mean().reindex(range(7))

    fig, ax = plt.subplots(figsize=(7, 4))
    ax.bar(weekday_names, wk_avg.values, color="#2563eb")
    ax.set_title("Average Unit Sales by Weekday (Open Store Days)")
    ax.set_xlabel("Weekday")
    ax.set_ylabel("Mean Unit Sales")
    fig.tight_layout()
    p1 = out_dir / "sales_by_weekday.png"
    fig.savefig(p1, dpi=150)
    plt.close(fig)
    saved.append(p1)

    # 2. Promotion vs No Promotion
    promo_avg = open_df.groupby("onpromotion")["unit_sales"].mean().reindex([0, 1])
    fig, ax = plt.subplots(figsize=(5, 4))
    ax.bar(["No Promo (0)", "Promo (1)"], promo_avg.values, color=["#64748b", "#16a34a"])
    ax.set_title("Average Unit Sales: Promotion vs No Promotion")
    ax.set_ylabel("Mean Unit Sales")
    fig.tight_layout()
    p2 = out_dir / "sales_by_promo.png"
    fig.savefig(p2, dpi=150)
    plt.close(fig)
    saved.append(p2)

    # 3. Weekly total sales by family
    open_df["week"] = open_df["date"].dt.to_period("W").dt.start_time
    weekly_fam = (
        open_df.groupby(["week", "family"])["unit_sales"].sum().unstack(fill_value=0)
    )
    fig, ax = plt.subplots(figsize=(10, 5))
    weekly_fam.plot(ax=ax, linewidth=1.6)
    ax.set_title("Weekly Total Unit Sales by Family")
    ax.set_xlabel("Week")
    ax.set_ylabel("Total Unit Sales")
    ax.legend(title="Family", bbox_to_anchor=(1.02, 1), loc="upper left", fontsize=8)
    fig.tight_layout()
    p3 = out_dir / "weekly_sales_by_family.png"
    fig.savefig(p3, dpi=150)
    plt.close(fig)
    saved.append(p3)

    # 4. Histogram of zero-day share per series
    zero_share = (
        open_df.assign(is_zero=(open_df["unit_sales"] == 0).astype(float))
        .groupby(["store_nbr", "item_nbr"])["is_zero"]
        .mean()
    )
    fig, ax = plt.subplots(figsize=(7, 4))
    ax.hist(zero_share.values, bins=25, color="#f59e0b", edgecolor="white")
    ax.set_title("Distribution of Zero-Sales Day Share per Series")
    ax.set_xlabel("Share of Zero-Sales Open Days")
    ax.set_ylabel("Number of Series")
    fig.tight_layout()
    p4 = out_dir / "zero_day_share_hist.png"
    fig.savefig(p4, dpi=150)
    plt.close(fig)
    saved.append(p4)

    # 5. Store daily sales vs store transactions
    store_daily = (
        open_df.groupby(["store_nbr", "date"], as_index=False)
        .agg(total_sales=("unit_sales", "sum"), transactions=("transactions", "first"))
    )
    fig, ax = plt.subplots(figsize=(7, 4))
    for store_nbr, grp in store_daily.groupby("store_nbr"):
        ax.scatter(
            grp["transactions"],
            grp["total_sales"],
            alpha=0.45,
            s=14,
            label=f"Store {store_nbr}",
        )
    ax.set_title("Daily Store Perishable Sales vs Store Transactions")
    ax.set_xlabel("Store Transactions")
    ax.set_ylabel("Total Perishable Unit Sales")
    ax.legend(fontsize=8)
    fig.tight_layout()
    p5 = out_dir / "sales_vs_transactions.png"
    fig.savefig(p5, dpi=150)
    plt.close(fig)
    saved.append(p5)

    for p in saved:
        print(f"Saved figure: {p}")
    return saved


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate EDA figures.")
    parser.add_argument("--panel-path", type=Path, default=Path("data/processed/panel.parquet"))
    parser.add_argument("--out-dir", type=Path, default=Path("artifacts/figures"))
    args = parser.parse_args()

    generate_eda_figures(panel_path=args.panel_path, out_dir=args.out_dir)


if __name__ == "__main__":
    main()
