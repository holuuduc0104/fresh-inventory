import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface MlHealthResponse {
  status: string;
  model_name: string;
  model_version: string;
  last_sales_date: string | null;
}

export interface MlForecastItemInput {
  store_nbr: number;
  item_nbr: number;
  usable_stock: number;
  on_order: number;
  params: {
    lead_time_days: number;
    shelf_life_days: number;
    shortage_cost: number;
    waste_cost: number;
    order_multiple: number;
  };
}

export interface MlForecastRunRequest {
  origin_date: string;
  items: MlForecastItemInput[];
}

export interface MlForecastRowOut {
  store_nbr: number;
  item_nbr: number;
  horizon: number;
  p10: number;
  p50: number;
  p90: number;
}

export interface MlRecommendationRowOut {
  store_nbr: number;
  item_nbr: number;
  recommended_qty: number;
  unrounded_capped_order: number;
  rounding_excess: number;
  target_service_level: number;
  expected_cover_demand_mean: number;
  expected_cover_demand_std: number;
  usable_stock: number;
  on_order: number;
  order_up_to_level: number;
  cover_days: number;
  coverage_days: number;
  risk_flag: 'normal' | 'stockout' | 'overstock' | 'expiry';
  explanation: string;
}

export interface MlSkippedRowOut {
  store_nbr: number;
  item_nbr: number;
  reason: string;
}

export interface MlForecastRunResponse {
  origin_date: string;
  model_version: string;
  forecasts: MlForecastRowOut[];
  recommendations: MlRecommendationRowOut[];
  skipped: MlSkippedRowOut[];
}

@Injectable()
export class MlClientService {
  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {}

  private getBaseUrl(): string {
    return (
      process.env.ML_SERVICE_URL ??
      this.configService.get<string>('ML_SERVICE_URL') ??
      'http://localhost:8000'
    ).replace(/\/+$/, '');
  }

  private getTimeoutMs(): number {
    const raw = process.env.ML_TIMEOUT_MS ?? this.configService.get<string>('ML_TIMEOUT_MS');
    const parsed = raw ? Number.parseInt(raw, 10) : 120000;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 120000;
  }

  async getHealth(): Promise<MlHealthResponse> {
    const url = `${this.getBaseUrl()}/health`;
    const timeoutMs = Math.min(this.getTimeoutMs(), 10000);
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`ML /health returned HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    return (await res.json()) as MlHealthResponse;
  }

  async runForecast(payload: MlForecastRunRequest): Promise<MlForecastRunResponse> {
    const url = `${this.getBaseUrl()}/forecast/run`;
    const timeoutMs = this.getTimeoutMs();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`ML /forecast/run returned HTTP ${res.status}: ${body.slice(0, 500)}`);
    }
    return (await res.json()) as MlForecastRunResponse;
  }
}
