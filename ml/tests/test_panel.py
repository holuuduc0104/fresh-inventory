import pandas as pd
import pytest

from src.data.panel import build_panel


def test_build_panel_fills_zeros_flags_closed_and_clips_negatives():
    # 2 stores x 2 items x 3 days (2017-01-01 .. 2017-01-03) = 12 rows
    # Store 1 is open all 3 days (has at least one row each day).
    # Store 2 has NO rows at all on 2017-01-02 -> store closed on 2017-01-02.
    # Item 10 on Store 1 day 2017-01-01 has negative sales (-3.5) -> clipped to 0.
    # Item 20 on Store 1 day 2017-01-02 is missing -> filled with 0, is_store_closed=0.
    train_df = pd.DataFrame(
        {
            "date": ["2017-01-01", "2017-01-01", "2017-01-02", "2017-01-03", "2017-01-03"],
            "store_nbr": [1, 2, 1, 1, 2],
            "item_nbr": [10, 10, 10, 20, 10],
            "unit_sales": [-3.5, 5.0, 8.0, 4.0, 6.0],
            "onpromotion": [True, None, "True", False, 1],
        }
    )
    items_df = pd.DataFrame(
        {
            "item_nbr": [10, 20],
            "family": ["DAIRY", "PRODUCE"],
            "class": [1001, 2001],
            "perishable": [1, 1],
        }
    )
    stores_df = pd.DataFrame(
        {
            "store_nbr": [1, 2],
            "city": ["Quito", "Guayaquil"],
            "type": ["A", "B"],
            "cluster": [1, 2],
        }
    )
    transactions_df = pd.DataFrame(
        {
            "date": ["2017-01-01", "2017-01-02", "2017-01-03", "2017-01-01"],
            "store_nbr": [1, 1, 1, 2],
            "transactions": [100, 110, 120, 80],
        }
    )

    panel, stats = build_panel(
        train_df=train_df,
        items_df=items_df,
        stores_df=stores_df,
        transactions_df=transactions_df,
        start_date="2017-01-01",
        end_date="2017-01-03",
    )

    assert len(panel) == 12
    assert stats["negative_unit_sales_count"] == 1
    assert stats["negative_unit_sales_share"] == pytest.approx(1.0 / 5.0)

    # Negative sales clipped to 0
    row_s1_i10_d1 = panel[
        (panel["store_nbr"] == 1)
        & (panel["item_nbr"] == 10)
        & (panel["date"] == pd.Timestamp("2017-01-01"))
    ].iloc[0]
    assert row_s1_i10_d1["unit_sales"] == 0.0
    assert row_s1_i10_d1["onpromotion"] == 1
    assert row_s1_i10_d1["is_store_closed"] == 0

    # Missing item on open store day -> filled with 0, not closed
    row_s1_i20_d2 = panel[
        (panel["store_nbr"] == 1)
        & (panel["item_nbr"] == 20)
        & (panel["date"] == pd.Timestamp("2017-01-02"))
    ].iloc[0]
    assert row_s1_i20_d2["unit_sales"] == 0.0
    assert row_s1_i20_d2["is_store_closed"] == 0
    assert row_s1_i20_d2["is_filled_zero"] == 1
    assert row_s1_i20_d2["onpromotion"] == 0

    # Store 2 on 2017-01-02 has no rows -> marked is_store_closed=1
    s2_d2 = panel[
        (panel["store_nbr"] == 2) & (panel["date"] == pd.Timestamp("2017-01-02"))
    ]
    assert (s2_d2["is_store_closed"] == 1).all()
    assert (s2_d2["is_filled_zero"] == 0).all()
