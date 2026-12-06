"""Chronological train/validation/test split and weekly rolling-origin utilities.

Split boundaries:
- Train:      up to 2017-06-20
- Validation: 2017-06-21 .. 2017-07-18 (28 days = 4 weekly rolling origins x 7 days)
- Test:       2017-07-19 .. 2017-08-15 (28 days = 4 weekly rolling origins x 7 days)

Rolling-origin evaluation protocol:
For a 28-day evaluation window [period_start, period_end], four weekly forecast
origins are generated at 7-day intervals:
  origin_k = period_start - 1 day + 7 * k  (for k = 0, 1, 2, 3)
At each origin, the model uses history up to and including `origin_k` to forecast
the next 7 days: [origin_k + 1 day .. origin_k + 7 days] (horizon 1..7).
"""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

TRAIN_END = "2017-06-20"
VAL_START = "2017-06-21"
VAL_END = "2017-07-18"
TEST_START = "2017-07-19"
TEST_END = "2017-08-15"
HORIZON_DAYS = 7


@dataclass(frozen=True)
class RollingWindow:
    """Single rolling-origin forecast window."""

    origin: pd.Timestamp
    target_start: pd.Timestamp
    target_end: pd.Timestamp


def split_panel(
    panel: pd.DataFrame,
    train_end: str = TRAIN_END,
    val_start: str = VAL_START,
    val_end: str = VAL_END,
    test_start: str = TEST_START,
    test_end: str = TEST_END,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Split a panel DataFrame chronologically into train, validation, and test sets."""
    dates = pd.to_datetime(panel["date"])
    train = panel[dates <= pd.Timestamp(train_end)].copy()
    val = panel[(dates >= pd.Timestamp(val_start)) & (dates <= pd.Timestamp(val_end))].copy()
    test = panel[(dates >= pd.Timestamp(test_start)) & (dates <= pd.Timestamp(test_end))].copy()
    return train, val, test


def get_rolling_origins(
    period_start: str,
    period_end: str,
    horizon: int = HORIZON_DAYS,
    step: int = HORIZON_DAYS,
) -> list[RollingWindow]:
    """Generate weekly rolling-origin forecast windows covering [period_start, period_end].

    Each RollingWindow has:
    - `origin`: last observed date before the forecast horizon starts
    - `target_start`: origin + 1 day
    - `target_end`: min(origin + horizon days, period_end)
    """
    start_ts = pd.Timestamp(period_start)
    end_ts = pd.Timestamp(period_end)

    windows: list[RollingWindow] = []
    target_start = start_ts
    while target_start <= end_ts:
        origin = target_start - pd.Timedelta(days=1)
        target_end = min(target_start + pd.Timedelta(days=horizon - 1), end_ts)
        windows.append(
            RollingWindow(
                origin=origin,
                target_start=target_start,
                target_end=target_end,
            )
        )
        target_start = target_start + pd.Timedelta(days=step)
    return windows
