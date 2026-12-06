"""Loc dataset Favorita xuong ban nho de lam do an.

Cach dung:
    python filter_favorita.py --data-dir ./favorita_raw --out-dir ./data --stores 5 --items 100 --months 12

Dau ra (trong --out-dir): train_small.csv, items_small.csv, stores_small.csv,
transactions_small.csv, holidays_events.csv, oil.csv, summary.txt
"""
import argparse
import os
import shutil

import pandas as pd

CHUNK = 5_000_000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--stores", type=int, default=5)
    ap.add_argument("--items", type=int, default=100)
    ap.add_argument("--months", type=int, default=12)
    ap.add_argument("--end", default="2017-08-15", help="ngay cuoi cua du lieu train")
    args = ap.parse_args()

    d, o = args.data_dir, args.out_dir
    os.makedirs(o, exist_ok=True)

    items = pd.read_csv(os.path.join(d, "items.csv"))
    stores = pd.read_csv(os.path.join(d, "stores.csv"))
    trans = pd.read_csv(os.path.join(d, "transactions.csv"), parse_dates=["date"])

    end = pd.Timestamp(args.end)
    start = end - pd.DateOffset(months=args.months) + pd.Timedelta(days=1)

    # 1) chon cua hang: nhieu giao dich nhat trong cua so thoi gian
    t_win = trans[(trans["date"] >= start) & (trans["date"] <= end)]
    top_stores = (
        t_win.groupby("store_nbr")["transactions"].sum().nlargest(args.stores).index.tolist()
    )

    # 2) chi lay mat hang perishable
    perish = set(items.loc[items["perishable"] == 1, "item_nbr"])

    # 3) doc train theo chunk, loc som
    parts = []
    for chunk in pd.read_csv(
        os.path.join(d, "train.csv"),
        usecols=["date", "store_nbr", "item_nbr", "unit_sales", "onpromotion"],
        parse_dates=["date"],
        chunksize=CHUNK,
    ):
        m = (
            chunk["store_nbr"].isin(top_stores)
            & chunk["item_nbr"].isin(perish)
            & (chunk["date"] >= start)
            & (chunk["date"] <= end)
        )
        if m.any():
            parts.append(chunk[m])
    df = pd.concat(parts, ignore_index=True)

    # 4) chon K mat hang co nhieu ngay ban nhat (du lich su, it thua)
    pos = df[df["unit_sales"] > 0]
    days_sold = pos.groupby("item_nbr")["date"].nunique()
    top_items = days_sold.nlargest(args.items).index.tolist()
    df = df[df["item_nbr"].isin(top_items)].sort_values(["store_nbr", "item_nbr", "date"])

    # 5) ghi file
    df.to_csv(os.path.join(o, "train_small.csv"), index=False)
    items[items["item_nbr"].isin(top_items)].to_csv(os.path.join(o, "items_small.csv"), index=False)
    stores[stores["store_nbr"].isin(top_stores)].to_csv(os.path.join(o, "stores_small.csv"), index=False)
    t_win[t_win["store_nbr"].isin(top_stores)].to_csv(
        os.path.join(o, "transactions_small.csv"), index=False
    )
    for f in ("holidays_events.csv", "oil.csv"):
        src = os.path.join(d, f)
        if os.path.exists(src):
            shutil.copy(src, os.path.join(o, f))

    summary = (
        f"Cua so thoi gian: {start.date()} -> {end.date()}\n"
        f"Cua hang ({len(top_stores)}): {top_stores}\n"
        f"Mat hang ({len(top_items)}): perishable, top theo so ngay co ban\n"
        f"So dong train_small: {len(df):,}\n"
        f"So chuoi (store x item): {df.groupby(['store_nbr', 'item_nbr']).ngroups}\n"
        f"Ty le dong unit_sales < 0 (hang tra): {(df['unit_sales'] < 0).mean():.3%}\n"
    )
    with open(os.path.join(o, "summary.txt"), "w", encoding="utf-8") as f:
        f.write(summary)
    print(summary)


if __name__ == "__main__":
    main()