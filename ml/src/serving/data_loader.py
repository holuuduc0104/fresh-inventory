"""Database and static reference data loaders for ML serving."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine


def create_db_engine(database_url: str) -> Engine:
    """Create a SQLAlchemy engine with pre-ping enabled."""
    return create_engine(database_url, pool_pre_ping=True, pool_recycle=3600)


def load_static_metadata(interim_dir: Path) -> dict[str, pd.DataFrame]:
    """Load static Favorita reference tables (items, stores, holidays, oil)."""
    return {
        "items_df": pd.read_csv(interim_dir / "items_small.csv"),
        "stores_df": pd.read_csv(interim_dir / "stores_small.csv"),
        "holidays_df": pd.read_csv(interim_dir / "holidays_events.csv"),
        "oil_df": pd.read_csv(interim_dir / "oil.csv"),
    }


def get_last_sales_date(engine: Engine) -> str | None:
    """Query the latest sale_date present in sales_history."""
    with engine.connect() as conn:
        row = conn.execute(text("SELECT MAX(sale_date) FROM sales_history")).fetchone()
    if not row or row[0] is None:
        return None
    return pd.Timestamp(row[0]).strftime("%Y-%m-%d")


def load_serving_data(
    engine: Engine,
    origin_date: pd.Timestamp,
    lookback_days: int = 40,
) -> dict[str, Any]:
    """Load causal sales history <= origin_date, store transactions, and future promo schedule.

    Note:
    - Unit sales are queried strictly <= origin_date (no future sales leakage).
    - Future rows (origin_date, origin_date + 7d] read ONLY `on_promotion` to match
      the training/evaluation pipeline's known promotion schedule assumption.
    """
    hist_start = max(
        pd.Timestamp("2016-08-16"),
        origin_date - pd.Timedelta(days=lookback_days),
    )
    hist_start_str = hist_start.strftime("%Y-%m-%d")
    origin_str = origin_date.strftime("%Y-%m-%d")
    future_end_str = (origin_date + pd.Timedelta(days=7)).strftime("%Y-%m-%d")

    sales_sql = text(
        """
        SELECT
            sh.sale_date AS date,
            CAST(s.code AS SIGNED) AS store_nbr,
            CAST(p.sku AS SIGNED) AS item_nbr,
            CAST(sh.unit_sales AS DOUBLE) AS unit_sales,
            sh.on_promotion AS onpromotion
        FROM sales_history sh
        JOIN stores s ON s.id = sh.store_id
        JOIN products p ON p.id = sh.product_id
        WHERE sh.sale_date >= :hist_start AND sh.sale_date <= :origin_date
        """
    )

    pos_pairs_sql = text(
        """
        SELECT DISTINCT
            CAST(s.code AS SIGNED) AS store_nbr,
            CAST(p.sku AS SIGNED) AS item_nbr
        FROM sales_history sh
        JOIN stores s ON s.id = sh.store_id
        JOIN products p ON p.id = sh.product_id
        WHERE sh.sale_date <= :origin_date AND sh.unit_sales > 0
        """
    )

    future_promo_sql = text(
        """
        SELECT
            sh.sale_date AS date,
            CAST(s.code AS SIGNED) AS store_nbr,
            CAST(p.sku AS SIGNED) AS item_nbr,
            sh.on_promotion AS onpromotion
        FROM sales_history sh
        JOIN stores s ON s.id = sh.store_id
        JOIN products p ON p.id = sh.product_id
        WHERE sh.sale_date > :origin_date AND sh.sale_date <= :future_end
        """
    )

    tx_sql = text(
        """
        SELECT
            dc.context_date AS date,
            CAST(s.code AS SIGNED) AS store_nbr,
            dc.transactions AS transactions
        FROM store_daily_context dc
        JOIN stores s ON s.id = dc.store_id
        WHERE dc.context_date >= :hist_start AND dc.context_date <= :origin_date
        """
    )

    params_hist = {"hist_start": hist_start_str, "origin_date": origin_str}
    params_future = {"origin_date": origin_str, "future_end": future_end_str}

    with engine.connect() as conn:
        sales_hist_df = pd.read_sql(sales_sql, conn, params=params_hist)
        pos_df = pd.read_sql(pos_pairs_sql, conn, params={"origin_date": origin_str})
        future_promo_df = pd.read_sql(future_promo_sql, conn, params=params_future)
        tx_df = pd.read_sql(tx_sql, conn, params=params_hist)

    positive_history_pairs = {
        (int(r.store_nbr), int(r.item_nbr))
        for r in pos_df.itertuples(index=False)
    }

    return {
        "hist_start": hist_start,
        "sales_hist_df": sales_hist_df,
        "positive_history_pairs": positive_history_pairs,
        "future_promo_df": future_promo_df,
        "tx_df": tx_df,
    }
