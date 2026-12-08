"""Pydantic schemas for the ML FastAPI serving endpoints."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field


class ItemParams(BaseModel):
    """Operational replenishment parameters for a store-item pair."""

    lead_time_days: int = Field(..., ge=1)
    shelf_life_days: int = Field(..., ge=1)
    shortage_cost: float = Field(..., gt=0)
    waste_cost: float = Field(..., gt=0)
    order_multiple: int = Field(..., ge=1)


class BatchInput(BaseModel):
    """Optional FIFO inventory batch remaining life entry."""

    qty: float = Field(..., ge=0)
    remaining_life_days: int = Field(..., ge=1)


class ForecastItemInput(BaseModel):
    """Single store-item input for forecast + replenishment run."""

    store_nbr: int = Field(..., ge=1)
    item_nbr: int = Field(..., ge=1)
    usable_stock: float = Field(..., ge=0)
    on_order: float = Field(default=0.0, ge=0)
    params: ItemParams
    batches: list[BatchInput] | None = None


class ForecastRunRequest(BaseModel):
    """Request payload for POST /forecast/run."""

    origin_date: date
    items: list[ForecastItemInput] = Field(..., min_length=1)


class ForecastRowOut(BaseModel):
    """Single horizon quantile forecast row."""

    store_nbr: int
    item_nbr: int
    horizon: int
    p10: float
    p50: float
    p90: float


class RecommendationRowOut(BaseModel):
    """Replenishment recommendation output matching recommend_order()."""

    store_nbr: int
    item_nbr: int
    recommended_qty: float
    unrounded_capped_order: float
    rounding_excess: float
    target_service_level: float
    expected_cover_demand_mean: float
    expected_cover_demand_std: float
    usable_stock: float
    on_order: float
    order_up_to_level: float
    cover_days: int
    coverage_days: float
    risk_flag: Literal["normal", "stockout", "overstock", "expiry"]
    explanation: str


class SkippedRowOut(BaseModel):
    """Store-item pair skipped during forecast/recommendation."""

    store_nbr: int
    item_nbr: int
    reason: str


class ForecastRunResponse(BaseModel):
    """Response payload for POST /forecast/run."""

    origin_date: str
    model_version: str
    forecasts: list[ForecastRowOut]
    recommendations: list[RecommendationRowOut]
    skipped: list[SkippedRowOut]


class HealthResponse(BaseModel):
    """Response payload for GET /health."""

    status: str
    model_name: str
    model_version: str
    last_sales_date: str | None
