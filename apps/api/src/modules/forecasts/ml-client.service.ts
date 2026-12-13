import { Inject, Injectable, Logger } from '@nestjs/common';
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

/**
 * `unreachable`: no usable HTTP response (refused, reset, socket closed, timeout).
 * `bad_response`: ML answered, but with an HTTP error or a body that is not JSON.
 */
export type MlErrorKind = 'unreachable' | 'bad_response';

export class MlServiceError extends Error {
  override readonly name = 'MlServiceError';

  constructor(
    readonly kind: MlErrorKind,
    /** Short root code, e.g. ECONNREFUSED, UND_ERR_SOCKET, ML_TIMEOUT, HTTP_500, INVALID_JSON. */
    readonly code: string,
    /** One line with code, cause, target and timing; safe to store and log. */
    readonly summary: string,
    readonly status?: number,
  ) {
    super(summary);
  }
}

interface FetchErrorInfo {
  code: string;
  name: string;
  message: string;
  causeCode?: string;
  causeMessage?: string;
}

/** Undici wraps network failures as TypeError('fetch failed') and keeps the real error in `cause`. */
export function describeFetchError(err: unknown): FetchErrorInfo {
  const e = err as { name?: string; message?: string; cause?: unknown };
  const name = e?.name ?? 'Error';
  const message = e?.message ?? String(err);
  const cause = e?.cause as
    | { code?: string; message?: string; errors?: Array<{ code?: string; message?: string }> }
    | undefined;
  // Connecting to a name with several addresses can fail with an AggregateError.
  const inner = cause?.code ? cause : (cause?.errors?.[0] ?? cause);
  const causeCode = inner?.code;
  const causeMessage = inner?.message || cause?.message;
  const code =
    name === 'TimeoutError' ? 'ML_TIMEOUT' : (causeCode ?? (name === 'AbortError' ? 'ABORTED' : name));
  return { code, name, message, causeCode, causeMessage };
}

/**
 * Connection failures where ML did not process the request (refused, reset, socket closed
 * before a response, connect timeout). Only these are retried. Not retried: ENOTFOUND (a
 * configuration error), ML_TIMEOUT (ML may still be working), HTTP errors and bad bodies.
 */
const RETRYABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);
const DEFAULT_RETRY_DELAYS_MS = [1000, 3000];

/** Drops credentials and query from a URL before it is logged or stored. */
function safeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = '';
    u.password = '';
    u.search = '';
    return u.toString();
  } catch {
    return '<invalid ML_SERVICE_URL>';
  }
}

@Injectable()
export class MlClientService {
  private readonly logger = new Logger(MlClientService.name);

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {}

  private getBaseUrl(): string {
    return (
      process.env.ML_SERVICE_URL ??
      this.configService.get<string>('ML_SERVICE_URL') ??
      'http://127.0.0.1:8000'
    ).replace(/\/+$/, '');
  }

  private getTimeoutMs(): number {
    const raw = process.env.ML_TIMEOUT_MS ?? this.configService.get<string>('ML_TIMEOUT_MS');
    const parsed = raw ? Number.parseInt(raw, 10) : 120000;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 120000;
  }

  /** Waits between attempts; ML_RETRY_DELAYS_MS="1000,3000" by default, "" disables retries. */
  private getRetryDelaysMs(): number[] {
    const raw =
      process.env.ML_RETRY_DELAYS_MS ?? this.configService.get<string>('ML_RETRY_DELAYS_MS');
    if (raw === undefined) return DEFAULT_RETRY_DELAYS_MS;
    return raw
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n >= 0);
  }

  async getHealth(): Promise<MlHealthResponse> {
    return this.requestJson<MlHealthResponse>('GET', '/health', undefined, {
      timeoutMs: Math.min(this.getTimeoutMs(), 10000),
    });
  }

  async runForecast(payload: MlForecastRunRequest): Promise<MlForecastRunResponse> {
    return this.requestJson<MlForecastRunResponse>('POST', '/forecast/run', payload, {
      timeoutMs: this.getTimeoutMs(),
    });
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    payload: unknown,
    opts: { timeoutMs: number },
  ): Promise<T> {
    const url = `${this.getBaseUrl()}${path}`;
    const target = `${method} ${safeUrl(url)}`;
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    const retryDelaysMs = this.getRetryDelaysMs();
    const maxAttempts = retryDelaysMs.length + 1;

    let res: Response | undefined;
    let startedAt = Date.now();
    for (let attempt = 1; res === undefined; attempt += 1) {
      startedAt = Date.now();
      try {
        res = await fetch(url, {
          method,
          ...(body === undefined
            ? {}
            : { headers: { 'Content-Type': 'application/json' }, body }),
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
      } catch (err) {
        const info = describeFetchError(err);
        const elapsedMs = Date.now() - startedAt;
        const details =
          `${target} attempt=${attempt}/${maxAttempts} name=${info.name} message="${info.message}" ` +
          `cause.code=${info.causeCode ?? '-'} cause.message="${info.causeMessage ?? '-'}" ` +
          `elapsedMs=${elapsedMs} timeoutMs=${opts.timeoutMs} bodyBytes=${body?.length ?? 0}`;

        if (RETRYABLE_CODES.has(info.code) && attempt < maxAttempts) {
          const delayMs = retryDelaysMs[attempt - 1];
          this.logger.warn(`ML request failed, retrying in ${delayMs} ms: ${details}`);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }

        const hint =
          info.code === 'ENOTFOUND'
            ? ' Hint: check ML_SERVICE_URL; the host "ml" only resolves inside Docker.'
            : '';
        this.logger.error(`ML request failed: ${details}.${hint}`);
        const summary =
          `${info.code}: ${info.causeMessage ?? info.message} ` +
          `(${target}, attempt ${attempt}/${maxAttempts}, after ${elapsedMs} ms, timeout ${opts.timeoutMs} ms)`;
        throw new MlServiceError('unreachable', info.code, summary);
      }
    }

    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      const info = describeFetchError(err);
      const summary =
        `${info.code}: ${info.causeMessage ?? info.message} while reading the response ` +
        `(${target}, HTTP ${res.status}, after ${Date.now() - startedAt} ms)`;
      this.logger.error(`ML response body failed: ${summary}`);
      throw new MlServiceError('unreachable', info.code, summary);
    }
    const elapsedMs = Date.now() - startedAt;
    if (!res.ok) {
      const summary = `HTTP_${res.status}: ${text.slice(0, 300)} (${target}, after ${elapsedMs} ms)`;
      this.logger.error(`ML returned an error: ${summary}`);
      throw new MlServiceError('bad_response', `HTTP_${res.status}`, summary, res.status);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      const summary = `INVALID_JSON: ${text.slice(0, 200)} (${target}, after ${elapsedMs} ms)`;
      this.logger.error(`ML returned a body that is not JSON: ${summary}`);
      throw new MlServiceError('bad_response', 'INVALID_JSON', summary, res.status);
    }
  }
}
