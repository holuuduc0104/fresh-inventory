import numpy as np
import pandas as pd
import pytest

from src.models.metrics import compute_series_mase_scales, mase, pinball_loss, wape


def test_wape_hand_computed():
    y_true = np.array([10.0, 20.0, 30.0])
    y_pred = np.array([12.0, 15.0, 33.0])
    # |10-12| + |20-15| + |30-33| = 2 + 5 + 3 = 10; sum(y_true) = 60 -> 10/60 = 1/6
    assert wape(y_true, y_pred) == pytest.approx(10.0 / 60.0)


def test_wape_zero_denominator():
    assert np.isnan(wape([0.0, 0.0], [1.0, 2.0]))


def test_mase_hand_computed():
    y_true = np.array([10.0, 14.0])
    y_pred = np.array([12.0, 10.0])
    # MAE = (2 + 4) / 2 = 3.0; scale = 1.5 -> MASE = 2.0
    assert mase(y_true, y_pred, scale=1.5) == pytest.approx(2.0)


def test_compute_series_mase_scales_excludes_closed():
    dates = pd.date_range("2017-01-01", periods=9, freq="D")
    # Values on open days: [2, 4, 6, 8, 10, 12, 14, 5, 10]
    # Pairs (t, t-7): day 7 vs day 0 -> |5 - 2| = 3; day 8 vs day 1 -> |10 - 4| = 6 -> mean = 4.5
    sales = [2.0, 4.0, 6.0, 8.0, 10.0, 12.0, 14.0, 5.0, 10.0]
    closed = [0, 0, 0, 0, 0, 0, 0, 0, 0]
    df = pd.DataFrame(
        {
            "store_nbr": 1,
            "item_nbr": 101,
            "date": dates,
            "unit_sales": sales,
            "is_store_closed": closed,
        }
    )
    scales = compute_series_mase_scales(df, m=7)
    assert scales.loc[(1, 101)] == pytest.approx(4.5)

    # Mark day 8 as closed -> only pair (7, 0) remains -> scale = 3.0
    df.loc[8, "is_store_closed"] = 1
    scales_closed = compute_series_mase_scales(df, m=7)
    assert scales_closed.loc[(1, 101)] == pytest.approx(3.0)


def test_pinball_loss_hand_computed():
    y_true = np.array([10.0, 10.0])
    y_pred = np.array([12.0, 6.0])
    # q = 0.9:
    # idx 0: diff = -2 -> max(0.9*(-2), -0.1*(-2)) = 0.2
    # idx 1: diff = +4 -> max(0.9*4, -0.1*4) = 3.6
    # mean = 1.9
    assert pinball_loss(y_true, y_pred, q=0.9) == pytest.approx(1.9)
    # q = 0.5: mean(|diff|) * 0.5 = ((2 + 4) / 2) * 0.5 = 1.5
    assert pinball_loss(y_true, y_pred, q=0.5) == pytest.approx(1.5)
