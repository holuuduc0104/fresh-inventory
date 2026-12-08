"""Tests for ML FastAPI serving layer, parity with offline evaluation, and newsvendor fields."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from src.policy.newsvendor import recommend_order
from src.serving.app import create_app
from src.serving.data_loader import load_static_metadata
from src.serving.predictor import load_predictor_bundle, predict_single_origin


def test_recommend_order_includes_order_up_to_level_and_cover_days() -> None:
    rec = recommend_order(
        p10=[8.0, 8.0, 8.0, 8.0, 8.0, 8.0, 8.0],
        p50=[10.0, 10.0, 10.0, 10.0, 10.0, 10.0, 10.0],
        p90=[14.0, 14.0, 14.0, 14.0, 14.0, 14.0, 14.0],
        batches_remaining_life=[(5.0, 4)],
        on_order=0.0,
        lead_time_days=2,
        shelf_life_days=4,
        shortage_cost=4.8,
        waste_cost=3.9,
        order_multiple=4,
        review_period=1,
        rho=0.3,
        z_delta=-0.25,
    )
    assert "order_up_to_level" in rec
    assert "cover_days" in rec
    assert rec["cover_days"] == 3
    assert isinstance(rec["cover_days"], int)
    assert rec["order_up_to_level"] >= 0.0
    assert rec["recommended_qty"] >= 0.0
    assert "coverage_days" in rec


def test_single_origin_forecast_parity_at_2017_07_18() -> None:
    """Serving forecasts at origin_date=2017-07-18 must match offline test_daily_forecasts < 1e-6."""
    daily_path = Path("data/processed/test_daily_forecasts.parquet")
    if not daily_path.exists():
        return

    offline = pd.read_parquet(daily_path)
    offline["origin_date"] = pd.to_datetime(offline["origin_date"])
    off_18 = offline[offline["origin_date"] == pd.Timestamp("2017-07-18")].sort_values(
        ["store_nbr", "item_nbr", "horizon"]
    ).reset_index(drop=True)
    assert len(off_18) == 3486

    bundle = load_predictor_bundle(Path("artifacts/models"), Path("artifacts/metrics"))
    static_meta = load_static_metadata(Path("data/interim"))

    origin_ts = pd.Timestamp("2017-07-18")
    hist_start_ts = origin_ts - pd.Timedelta(days=40)
    future_end_ts = origin_ts + pd.Timedelta(days=7)

    train_raw = pd.read_csv(Path("data/interim/train_small.csv"), low_memory=False)
    train_raw["date"] = pd.to_datetime(train_raw["date"])

    # Positive sales strictly <= origin_date (498 series)
    pos_df = train_raw[(train_raw["date"] <= origin_ts) & (train_raw["unit_sales"] > 0)]
    pos_pairs = {(int(r.store_nbr), int(r.item_nbr)) for r in pos_df[["store_nbr", "item_nbr"]].drop_duplicates().itertuples(index=False)}

    sales_hist_df = train_raw[
        (train_raw["date"] >= hist_start_ts) & (train_raw["date"] <= origin_ts)
    ].copy()
    future_promo_df = train_raw[
        (train_raw["date"] > origin_ts) & (train_raw["date"] <= future_end_ts)
    ][["date", "store_nbr", "item_nbr", "onpromotion"]].copy()

    tx_raw = pd.read_csv(Path("data/interim/transactions_small.csv"))
    tx_raw["date"] = pd.to_datetime(tx_raw["date"])
    tx_df = tx_raw[(tx_raw["date"] >= hist_start_ts) & (tx_raw["date"] <= origin_ts)].copy()

    all_pairs = [
        (int(s), int(i))
        for s in static_meta["stores_df"]["store_nbr"].tolist()
        for i in static_meta["items_df"]["item_nbr"].tolist()
    ]

    srv_df, skipped = predict_single_origin(
        origin_date=origin_ts,
        requested_pairs=all_pairs,
        sales_hist_df=sales_hist_df,
        positive_history_pairs=pos_pairs,
        future_promo_df=future_promo_df,
        tx_df=tx_df,
        items_df=static_meta["items_df"],
        stores_df=static_meta["stores_df"],
        holidays_df=static_meta["holidays_df"],
        oil_df=static_meta["oil_df"],
        boosters=bundle["boosters"],
        meta=bundle["meta"],
        hist_start=hist_start_ts,
    )

    assert len(skipped) == 2
    assert len(srv_df) == len(off_18) == 3486

    merged = off_18.merge(
        srv_df,
        on=["store_nbr", "item_nbr", "horizon"],
        suffixes=("_off", "_srv"),
    )
    assert len(merged) == 3486

    diff_p10 = float(np.max(np.abs(merged["p10_off"] - merged["p10_srv"])))
    diff_p50 = float(np.max(np.abs(merged["p50_off"] - merged["p50_srv"])))
    diff_p90 = float(np.max(np.abs(merged["p90_off"] - merged["p90_srv"])))
    assert diff_p10 < 1e-6, f"p10 max diff {diff_p10}"
    assert diff_p50 < 1e-6, f"p50 max diff {diff_p50}"
    assert diff_p90 < 1e-6, f"p90 max diff {diff_p90}"

    assert bool((merged["p10_srv"] >= 0).all())
    assert bool((merged["p10_srv"] <= merged["p50_srv"]).all())
    assert bool((merged["p50_srv"] <= merged["p90_srv"]).all())


def test_fastapi_validation_400_and_missing_history_skipped(monkeypatch) -> None:
    app = create_app(
        models_dir=Path("artifacts/models"),
        metrics_dir=Path("artifacts/metrics"),
        interim_dir=Path("data/interim"),
        database_url=None,
    )

    origin_ts = pd.Timestamp("2017-07-18")
    hist_start_ts = origin_ts - pd.Timedelta(days=40)
    train_raw = pd.read_csv(Path("data/interim/train_small.csv"), low_memory=False)
    train_raw["date"] = pd.to_datetime(train_raw["date"])
    sales_hist = train_raw[
        (train_raw["date"] >= hist_start_ts) & (train_raw["date"] <= origin_ts)
    ].copy()
    tx_raw = pd.read_csv(Path("data/interim/transactions_small.csv"))
    tx_raw["date"] = pd.to_datetime(tx_raw["date"])
    tx_hist = tx_raw[(tx_raw["date"] >= hist_start_ts) & (tx_raw["date"] <= origin_ts)].copy()

    def fake_load_serving_data(engine, origin_date, lookback_days=40):
        return {
            "hist_start": hist_start_ts,
            "sales_hist_df": sales_hist,
            "positive_history_pairs": {(3, 103665)},
            "future_promo_df": pd.DataFrame(columns=["date", "store_nbr", "item_nbr", "onpromotion"]),
            "tx_df": tx_hist,
        }

    monkeypatch.setattr("src.serving.app.load_serving_data", fake_load_serving_data)
    monkeypatch.setattr("src.serving.app.get_last_sales_date", lambda engine: "2017-08-15")

    class _DummyEngine:
        def dispose(self) -> None:
            pass

    with TestClient(app) as client:
        app.state.engine = _DummyEngine()

        h = client.get("/health")
        assert h.status_code == 200
        assert h.json()["last_sales_date"] == "2017-08-15"

        # Invalid payload -> 400 (not 422)
        bad = client.post(
            "/forecast/run",
            json={
                "origin_date": "not-a-date",
                "items": [],
            },
        )
        assert bad.status_code == 400

        # Valid item (3, 103665) + missing history item (44, 457471)
        ok = client.post(
            "/forecast/run",
            json={
                "origin_date": "2017-07-18",
                "items": [
                    {
                        "store_nbr": 3,
                        "item_nbr": 103665,
                        "usable_stock": 5.0,
                        "on_order": 0.0,
                        "params": {
                            "lead_time_days": 1,
                            "shelf_life_days": 3,
                            "shortage_cost": 2.2,
                            "waste_cost": 1.5,
                            "order_multiple": 6,
                        },
                    },
                    {
                        "store_nbr": 44,
                        "item_nbr": 457471,
                        "usable_stock": 0.0,
                        "on_order": 0.0,
                        "params": {
                            "lead_time_days": 1,
                            "shelf_life_days": 3,
                            "shortage_cost": 2.2,
                            "waste_cost": 1.5,
                            "order_multiple": 6,
                        },
                    },
                ],
            },
        )
        assert ok.status_code == 200
        body = ok.json()
        assert len(body["forecasts"]) == 7
        assert len(body["recommendations"]) == 1
        assert body["recommendations"][0]["cover_days"] == 2
        assert "order_up_to_level" in body["recommendations"][0]
        assert len(body["skipped"]) == 1
        assert body["skipped"][0]["store_nbr"] == 44
        assert body["skipped"][0]["item_nbr"] == 457471
