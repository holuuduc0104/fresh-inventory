"""FastAPI application for demand forecasting and replenishment recommendations."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from src.serving.data_loader import (
    create_db_engine,
    get_last_sales_date,
    load_serving_data,
    load_static_metadata,
)
from src.serving.predictor import (
    build_recommendations_for_items,
    load_predictor_bundle,
    predict_single_origin,
)
from src.serving.schemas import (
    ForecastRowOut,
    ForecastRunRequest,
    ForecastRunResponse,
    HealthResponse,
    RecommendationRowOut,
    SkippedRowOut,
)


def create_app(
    models_dir: Path = Path("artifacts/models"),
    metrics_dir: Path = Path("artifacts/metrics"),
    interim_dir: Path = Path("data/interim"),
    database_url: str | None = None,
) -> FastAPI:
    """Create and configure the FastAPI serving application."""

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        bundle = load_predictor_bundle(models_dir=models_dir, metrics_dir=metrics_dir)
        static_meta = load_static_metadata(interim_dir=interim_dir)
        db_url = database_url or os.getenv("DATABASE_URL")
        engine = create_db_engine(db_url) if db_url else None

        application.state.bundle = bundle
        application.state.static_meta = static_meta
        application.state.engine = engine
        try:
            yield
        finally:
            if application.state.engine is not None:
                application.state.engine.dispose()

    application = FastAPI(
        title="Fresh Inventory ML Service",
        version="1.0.0",
        lifespan=lifespan,
    )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request,
        exc: RequestValidationError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=400,
            content={"detail": exc.errors()},
        )

    @application.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        bundle: dict[str, Any] = application.state.bundle
        engine = application.state.engine
        last_date = get_last_sales_date(engine) if engine is not None else None
        return HealthResponse(
            status="ok",
            model_name="lgbm_quantile",
            model_version=bundle["model_version"],
            last_sales_date=last_date,
        )

    @application.post("/forecast/run", response_model=ForecastRunResponse)
    def run_forecast(payload: ForecastRunRequest) -> ForecastRunResponse:
        bundle: dict[str, Any] = application.state.bundle
        static_meta: dict[str, pd.DataFrame] = application.state.static_meta
        engine = application.state.engine
        if engine is None:
            raise RuntimeError("DATABASE_URL is not configured for ML service")

        origin_ts = pd.Timestamp(payload.origin_date)
        origin_str = origin_ts.strftime("%Y-%m-%d")

        serving_data = load_serving_data(engine=engine, origin_date=origin_ts, lookback_days=40)
        requested_pairs = [(int(it.store_nbr), int(it.item_nbr)) for it in payload.items]

        forecasts_df, skipped_list = predict_single_origin(
            origin_date=origin_ts,
            requested_pairs=requested_pairs,
            sales_hist_df=serving_data["sales_hist_df"],
            positive_history_pairs=serving_data["positive_history_pairs"],
            future_promo_df=serving_data["future_promo_df"],
            tx_df=serving_data["tx_df"],
            items_df=static_meta["items_df"],
            stores_df=static_meta["stores_df"],
            holidays_df=static_meta["holidays_df"],
            oil_df=static_meta["oil_df"],
            boosters=bundle["boosters"],
            meta=bundle["meta"],
            hist_start=serving_data["hist_start"],
        )

        skipped_pairs = {(s["store_nbr"], s["item_nbr"]) for s in skipped_list}
        recs = build_recommendations_for_items(
            forecasts_df=forecasts_df,
            items=payload.items,
            skipped_pairs=skipped_pairs,
            rho=bundle["rho"],
            z_delta=bundle["z_delta"],
        )

        forecast_rows = [
            ForecastRowOut(
                store_nbr=int(r.store_nbr),
                item_nbr=int(r.item_nbr),
                horizon=int(r.horizon),
                p10=round(float(r.p10), 6),
                p50=round(float(r.p50), 6),
                p90=round(float(r.p90), 6),
            )
            for r in forecasts_df.itertuples(index=False)
        ]

        return ForecastRunResponse(
            origin_date=origin_str,
            model_version=bundle["model_version"],
            forecasts=forecast_rows,
            recommendations=[RecommendationRowOut(**r) for r in recs],
            skipped=[SkippedRowOut(**s) for s in skipped_list],
        )

    return application


app = create_app()
