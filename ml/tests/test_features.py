import numpy as np
import pandas as pd

from src.data.panel import build_panel
from src.features.build_features import (
    add_calendar_features,
    assert_no_leakage,
    build_feature_table,
    build_holiday_features,
)
from src.models.baselines import predict_seasonal_naive


def test_holiday_logic_transferred_and_transfer_and_locales():
    stores_df = pd.DataFrame(
        {
            "store_nbr": [1, 2],
            "city": ["Quito", "Cuenca"],
            "state": ["Pichincha", "Azuay"],
            "type": ["A", "B"],
            "cluster": [1, 2],
        }
    )
    holidays_df = pd.DataFrame(
        {
            "date": [
                "2017-01-01",  # National, transferred=True -> NOT holiday
                "2017-01-02",  # National, type=Transfer -> IS holiday for all
                "2017-01-03",  # National, type=Work Day -> NOT holiday
                "2017-01-04",  # Regional Azuay -> store 2 only
                "2017-01-05",  # Local Quito -> store 1 only
            ],
            "type": ["Holiday", "Transfer", "Work Day", "Holiday", "Holiday"],
            "locale": ["National", "National", "National", "Regional", "Local"],
            "locale_name": ["Ecuador", "Ecuador", "Ecuador", "Azuay", "Quito"],
            "description": ["d1", "d2", "d3", "d4", "d5"],
            "transferred": [True, False, False, False, False],
        }
    )
    dates = pd.date_range("2017-01-01", "2017-01-05", freq="D")
    hol = build_holiday_features(stores_df, holidays_df, dates)

    def _get(s, d):
        r = hol[(hol["store_nbr"] == s) & (hol["date"] == pd.Timestamp(d))].iloc[0]
        return int(r["is_holiday"]), str(r["holiday_type"])

    # Transferred holiday is NOT counted
    assert _get(1, "2017-01-01") == (0, "None")
    assert _get(2, "2017-01-01") == (0, "None")

    # Transfer IS counted
    assert _get(1, "2017-01-02") == (1, "Transfer")
    assert _get(2, "2017-01-02") == (1, "Transfer")

    # Work Day is NOT counted
    assert _get(1, "2017-01-03") == (0, "None")

    # Regional Azuay -> store 2 only
    assert _get(1, "2017-01-04") == (0, "None")
    assert _get(2, "2017-01-04") == (1, "Holiday")

    # Local Quito -> store 1 only
    assert _get(1, "2017-01-05") == (1, "Holiday")
    assert _get(2, "2017-01-05") == (0, "None")


def test_calendar_payday_features():
    dates = pd.Series(pd.to_datetime(["2017-02-15", "2017-02-28", "2017-03-01", "2017-03-17"]))
    cal = add_calendar_features(dates)
    assert cal["is_payday"].tolist() == [1, 1, 0, 0]
    assert cal["days_since_payday"].tolist() == [0, 0, 1, 2]


def test_feature_builder_no_leakage_and_alignment():
    dates = pd.date_range("2017-01-01", "2017-02-11", freq="D")  # 42 days
    rows = []
    for idx, d in enumerate(dates):
        for s in [1, 2]:
            # Close store 2 on 2017-02-02
            if s == 2 and d == pd.Timestamp("2017-02-02"):
                continue
            rows.append(
                {
                    "date": d.strftime("%Y-%m-%d"),
                    "store_nbr": s,
                    "item_nbr": 10,
                    "unit_sales": float(idx + s),
                    "onpromotion": int(idx % 3 == 0),
                }
            )
    train_df = pd.DataFrame(rows)
    items_df = pd.DataFrame(
        {"item_nbr": [10], "family": ["DAIRY"], "class": [1001], "perishable": [1]}
    )
    stores_df = pd.DataFrame(
        {
            "store_nbr": [1, 2],
            "city": ["Quito", "Cuenca"],
            "state": ["Pichincha", "Azuay"],
            "type": ["A", "B"],
            "cluster": [1, 2],
        }
    )
    tx_df = pd.DataFrame(
        [
            {"date": d.strftime("%Y-%m-%d"), "store_nbr": s, "transactions": 100 + idx}
            for idx, d in enumerate(dates)
            for s in [1, 2]
        ]
    )
    panel, _ = build_panel(
        train_df,
        items_df,
        stores_df,
        tx_df,
        start_date="2017-01-01",
        end_date="2017-02-11",
    )
    holidays_df = pd.DataFrame(
        {
            "date": ["2017-01-15"],
            "type": ["Holiday"],
            "locale": ["National"],
            "locale_name": ["Ecuador"],
            "description": ["Test"],
            "transferred": [False],
        }
    )
    oil_df = pd.DataFrame(
        {
            "date": [d.strftime("%Y-%m-%d") for d in dates[::2]],
            "dcoilwtico": [50.0 + i for i in range(len(dates[::2]))],
        }
    )

    feats = build_feature_table(
        panel=panel,
        holidays_df=holidays_df,
        oil_df=oil_df,
        stores_df=stores_df,
        train_end="2017-01-28",
        val_start="2017-01-29",
        val_end="2017-02-04",
        test_start="2017-02-05",
        test_end="2017-02-11",
    )

    assert len(feats) > 0
    assert_no_leakage(feats, panel, n_samples=min(80, len(feats)), seed=7)

    # Check exact row-count match with baselines on validation (where store 2 is closed 1 day)
    val_feats = feats[feats["split"] == "validation"]
    sn_val = predict_seasonal_naive(panel, "2017-01-29", "2017-02-04")
    sn_val_open = sn_val[sn_val["is_store_closed"] == 0]
    assert len(val_feats) == len(sn_val_open)
