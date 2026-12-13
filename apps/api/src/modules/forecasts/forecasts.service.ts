import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ForecastRunStatus,
  ForecastTriggerType,
  Prisma,
  PurchaseOrderStatus,
  RecommendationStatus,
  RiskFlag,
} from '@prisma/client';
import { ZERO, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ProductParametersService } from '../product-parameters/product-parameters.service.js';
import { BusinessDateService } from '../system/business-date.service.js';
import { QueryForecastRunsDto } from './dto/query-forecast-runs.dto.js';
import { QueryForecastsDto } from './dto/query-forecasts.dto.js';
import { QuerySalesHistoryDto } from './dto/query-sales-history.dto.js';
import {
  MlClientService,
  MlForecastItemInput,
  MlForecastRowOut,
  MlRecommendationRowOut,
  MlServiceError,
} from './ml-client.service.js';

const RISK_FLAG_MAP: Record<string, RiskFlag> = {
  normal: RiskFlag.normal,
  stockout: RiskFlag.stockout,
  overstock: RiskFlag.overstock,
  expiry: RiskFlag.expiry,
};

function addDaysUtc(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildEnglishExplanation(
  rec: MlRecommendationRowOut,
  seriesForecasts: MlForecastRowOut[],
  orderMultiple: number,
): string {
  const coverForecasts = seriesForecasts.filter((f) => f.horizon <= rec.cover_days);
  const p10Sum = coverForecasts.reduce((acc, f) => acc + f.p10, 0);
  const p90Sum = coverForecasts.reduce((acc, f) => acc + f.p90, 0);
  const recQty = Math.round(rec.recommended_qty);

  return (
    `Expected demand over the next ${rec.cover_days} days: ${rec.expected_cover_demand_mean.toFixed(1)} ` +
    `(likely range ${p10Sum.toFixed(1)} to ${p90Sum.toFixed(1)}). ` +
    `In stock ${rec.usable_stock.toFixed(1)}, on order ${rec.on_order.toFixed(1)}. ` +
    `Target stock level ${rec.order_up_to_level.toFixed(1)}, so the raw order is ${rec.unrounded_capped_order.toFixed(1)}; ` +
    `rounded to a multiple of ${orderMultiple} it becomes ${recQty}. ` +
    `The target level includes a safety adjustment calibrated on historical data, so it can be below expected demand.`
  );
}

@Injectable()
export class ForecastsService {
  private readonly logger = new Logger(ForecastsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
    @Inject(ProductParametersService)
    private readonly productParametersService: ProductParametersService,
    @Inject(MlClientService) private readonly mlClient: MlClientService,
  ) {}

  async runForecast(options: {
    triggerType: ForecastTriggerType;
    triggeredBy: number | null;
  }) {
    const running = await this.prisma.forecastRun.findFirst({
      where: { status: ForecastRunStatus.running },
    });
    if (running) {
      throw new ConflictException(
        `A forecast run (id=${running.id}) is already in progress`,
      );
    }

    const businessDate = await this.businessDateService.getBusinessDate();
    const originDateStr = toIsoDate(businessDate);

    const run = await this.prisma.forecastRun.create({
      data: {
        status: ForecastRunStatus.running,
        triggerType: options.triggerType,
        triggeredBy: options.triggeredBy,
        modelName: 'lgbm_quantile',
        modelVersion: 'pending',
        originDate: businessDate,
      },
    });

    try {
      const health = await this.mlClient.getHealth();
      const modelName = health.model_name || 'lgbm_quantile';
      const modelVersion = health.model_version || 'unknown';

      const [stores, products, unexpiredBatches, openPoItems] = await Promise.all([
        this.prisma.store.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } }),
        this.prisma.product.findMany({
          where: { isActive: true },
          orderBy: { id: 'asc' },
        }),
        this.prisma.inventoryBatch.findMany({
          where: {
            quantityOnHand: { gt: 0 },
            expiryDate: { gt: businessDate },
          },
          select: {
            storeId: true,
            productId: true,
            quantityOnHand: true,
          },
        }),
        this.prisma.purchaseOrderItem.findMany({
          where: {
            purchaseOrder: {
              status: {
                in: [PurchaseOrderStatus.ordered, PurchaseOrderStatus.partially_received],
              },
            },
          },
          select: {
            productId: true,
            quantity: true,
            receivedQuantity: true,
            purchaseOrder: { select: { storeId: true } },
          },
        }),
      ]);

      const usableStockByPair = new Map<string, Prisma.Decimal>();
      for (const batch of unexpiredBatches) {
        const key = `${batch.storeId}|${batch.productId}`;
        usableStockByPair.set(
          key,
          (usableStockByPair.get(key) ?? ZERO).add(toDecimal(batch.quantityOnHand)),
        );
      }

      const onOrderByPair = new Map<string, Prisma.Decimal>();
      for (const item of openPoItems) {
        const remaining = Prisma.Decimal.max(
          ZERO,
          toDecimal(item.quantity).sub(toDecimal(item.receivedQuantity)),
        );
        if (remaining.gt(ZERO)) {
          const key = `${item.purchaseOrder.storeId}|${item.productId}`;
          onOrderByPair.set(key, (onOrderByPair.get(key) ?? ZERO).add(remaining));
        }
      }

      const storeByCode = new Map<number, { id: number; code: string }>();
      for (const s of stores) {
        storeByCode.set(Number(s.code), { id: s.id, code: s.code });
      }
      const productBySku = new Map<number, { id: number; sku: string }>();
      for (const p of products) {
        productBySku.set(Number(p.sku), { id: p.id, sku: p.sku });
      }

      const pairs: Array<{
        storeId: number;
        productId: number;
        storeNbr: number;
        itemNbr: number;
      }> = [];
      for (const s of stores) {
        for (const p of products) {
          pairs.push({
            storeId: s.id,
            productId: p.id,
            storeNbr: Number(s.code),
            itemNbr: Number(p.sku),
          });
        }
      }

      const mlItems: MlForecastItemInput[] = [];
      const orderMultipleByPair = new Map<string, number>();

      const CHUNK = 25;
      for (let i = 0; i < pairs.length; i += CHUNK) {
        const slice = pairs.slice(i, i + CHUNK);
        const resolved = await Promise.all(
          slice.map(async (pair) => {
            try {
              const eff = await this.productParametersService.getEffectiveParameters(
                pair.productId,
                pair.storeId,
              );
              return { pair, eff };
            } catch (err) {
              if (err instanceof NotFoundException) {
                return null;
              }
              throw err;
            }
          }),
        );

        for (const entry of resolved) {
          if (!entry) continue;
          const { pair, eff } = entry;
          const pairKey = `${pair.storeId}|${pair.productId}`;
          const usable = toNum3(usableStockByPair.get(pairKey) ?? ZERO);
          const onOrder = toNum3(onOrderByPair.get(pairKey) ?? ZERO);
          orderMultipleByPair.set(pairKey, eff.orderMultiple);
          mlItems.push({
            store_nbr: pair.storeNbr,
            item_nbr: pair.itemNbr,
            usable_stock: usable,
            on_order: onOrder,
            params: {
              lead_time_days: eff.leadTimeDays,
              shelf_life_days: eff.shelfLifeDays,
              shortage_cost: Number(eff.shortageCost),
              waste_cost: Number(eff.wasteCost),
              order_multiple: eff.orderMultiple,
            },
          });
        }
      }

      if (mlItems.length === 0) {
        throw new Error('No active store-product pairs with effective parameters found');
      }

      const mlResp = await this.mlClient.runForecast({
        origin_date: originDateStr,
        items: mlItems,
      });

      const finalVersion = mlResp.model_version || modelVersion;

      // Group forecasts by (store_nbr, item_nbr) for building explanations
      const forecastsByPair = new Map<string, MlForecastRowOut[]>();
      const forecastRowsToInsert: Prisma.DemandForecastCreateManyInput[] = [];

      for (const f of mlResp.forecasts) {
        const store = storeByCode.get(f.store_nbr);
        const product = productBySku.get(f.item_nbr);
        if (!store || !product) continue;

        const key = `${f.store_nbr}|${f.item_nbr}`;
        let list = forecastsByPair.get(key);
        if (!list) {
          list = [];
          forecastsByPair.set(key, list);
        }
        list.push(f);

        forecastRowsToInsert.push({
          runId: run.id,
          productId: product.id,
          storeId: store.id,
          originDate: businessDate,
          targetDate: addDaysUtc(businessDate, f.horizon),
          horizonDays: f.horizon,
          p10: f.p10,
          p50: f.p50,
          p90: f.p90,
          modelName,
          modelVersion: finalVersion,
        });
      }

      const recRowsToInsert: Prisma.ReplenishmentRecommendationCreateManyInput[] = [];
      for (const r of mlResp.recommendations) {
        const store = storeByCode.get(r.store_nbr);
        const product = productBySku.get(r.item_nbr);
        if (!store || !product) continue;

        const riskFlag = RISK_FLAG_MAP[r.risk_flag] ?? RiskFlag.normal;
        const seriesForecasts = forecastsByPair.get(`${r.store_nbr}|${r.item_nbr}`) ?? [];
        const mult = orderMultipleByPair.get(`${store.id}|${product.id}`) ?? 1;
        const explanation = buildEnglishExplanation(r, seriesForecasts, mult);

        recRowsToInsert.push({
          runId: run.id,
          productId: product.id,
          storeId: store.id,
          recommendationDate: businessDate,
          recommendedQty: r.recommended_qty,
          coverDays: r.cover_days,
          usableStock: r.usable_stock,
          orderUpToLevel: r.order_up_to_level,
          targetServiceLevel: r.target_service_level,
          riskFlag,
          explanation,
          status: RecommendationStatus.pending,
        });
      }

      const updatedRun = await this.prisma.$transaction(
        async (tx) => {
          if (forecastRowsToInsert.length > 0) {
            await tx.demandForecast.createMany({ data: forecastRowsToInsert });
          }
          if (recRowsToInsert.length > 0) {
            await tx.replenishmentRecommendation.createMany({ data: recRowsToInsert });
          }
          return tx.forecastRun.update({
            where: { id: run.id },
            data: {
              status: ForecastRunStatus.succeeded,
              modelName,
              modelVersion: finalVersion,
              rowsWritten: forecastRowsToInsert.length + recRowsToInsert.length,
              skippedCount: mlResp.skipped.length,
              finishedAt: new Date(),
            },
          });
        },
        { timeout: 60000 },
      );

      return {
        run: updatedRun,
        forecasts_count: forecastRowsToInsert.length,
        recommendations_count: recRowsToInsert.length,
        skipped_count: mlResp.skipped.length,
        skipped: mlResp.skipped,
      };
    } catch (err) {
      await this.failRun(run.id, err);
    }
  }

  /**
   * Marks the run failed with a short root cause, logs the full error, and throws the
   * HTTP error for its category: ML unreachable (502), ML error (502) or internal (500).
   */
  private async failRun(runId: number, err: unknown): Promise<never> {
    let stored: string;
    if (err instanceof MlServiceError) {
      stored = err.summary;
    } else {
      const e = err as { name?: string; message?: string; code?: string };
      const code = e?.code ?? e?.name ?? 'Error';
      // Prisma messages span many lines; keep one line for the log and error_message.
      const oneLine = (e?.message ?? String(err)).replace(/\s+/g, ' ').trim();
      stored = `INTERNAL ${code}: ${oneLine}`;
    }
    this.logger.error(
      `Forecast run ${runId} failed: ${stored}`,
      err instanceof MlServiceError ? undefined : (err as Error)?.stack,
    );

    try {
      await this.prisma.forecastRun.update({
        where: { id: runId },
        data: {
          status: ForecastRunStatus.failed,
          errorMessage: stored.slice(0, 2000),
          finishedAt: new Date(),
        },
      });
    } catch (updateErr) {
      this.logger.error(
        `Could not mark forecast run ${runId} as failed: ${(updateErr as Error)?.message}`,
      );
    }

    if (err instanceof MlServiceError && err.kind === 'unreachable') {
      throw new BadGatewayException({
        statusCode: 502,
        error: 'Bad Gateway',
        code: 'ML_UNREACHABLE',
        message: 'The forecasting service could not be reached.',
        cause: err.code,
        run_id: runId,
      });
    }
    if (err instanceof MlServiceError) {
      throw new BadGatewayException({
        statusCode: 502,
        error: 'Bad Gateway',
        code: 'ML_ERROR',
        message: 'The forecasting service returned an error.',
        cause: err.code,
        run_id: runId,
      });
    }
    throw new InternalServerErrorException({
      statusCode: 500,
      error: 'Internal Server Error',
      code: 'FORECAST_SAVE_FAILED',
      message: 'The forecast could not be saved.',
      run_id: runId,
    });
  }

  async listRuns(query: QueryForecastRunsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.forecastRun.findMany({
        skip,
        take: limit,
        orderBy: { id: 'desc' },
        include: {
          triggeredByUser: { select: { id: true, name: true, email: true } },
        },
      }),
      this.prisma.forecastRun.count(),
    ]);

    return { items, total, page, limit };
  }

  async getRunById(id: number) {
    const run = await this.prisma.forecastRun.findUnique({
      where: { id },
      include: {
        triggeredByUser: { select: { id: true, name: true, email: true } },
      },
    });
    if (!run) {
      throw new NotFoundException(`ForecastRun ${id} not found`);
    }
    return run;
  }

  async listForecasts(query: QueryForecastsDto) {
    let runId = query.run_id;
    if (runId === undefined) {
      const latest = await this.prisma.forecastRun.findFirst({
        where: { status: ForecastRunStatus.succeeded },
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      if (!latest) {
        return { items: [], total: 0, page: query.page ?? 1, limit: query.limit ?? 50, run_id: null };
      }
      runId = latest.id;
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.DemandForecastWhereInput = {
      runId,
      ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
      ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.demandForecast.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ storeId: 'asc' }, { productId: 'asc' }, { horizonDays: 'asc' }],
        include: {
          store: { select: { id: true, code: true, name: true } },
          product: { select: { id: true, sku: true, name: true, category: true } },
        },
      }),
      this.prisma.demandForecast.count({ where }),
    ]);

    return { items, total, page, limit, run_id: runId };
  }

  async listSalesHistory(query: QuerySalesHistoryDto) {
    const businessDate = await this.businessDateService.getBusinessDate();
    const toDate = query.to ? new Date(`${query.to}T00:00:00.000Z`) : businessDate;
    const fromDate = query.from
      ? new Date(`${query.from}T00:00:00.000Z`)
      : addDaysUtc(toDate, -90);

    if (fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException('from date must be on or before to date');
    }

    const diffDays = Math.round((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays > 400) {
      throw new BadRequestException('Date range cannot exceed 400 days');
    }

    const items = await this.prisma.salesHistory.findMany({
      where: {
        saleDate: { gte: fromDate, lte: toDate },
        ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
        ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
      },
      orderBy: [{ saleDate: 'asc' }, { storeId: 'asc' }, { productId: 'asc' }],
      take: 5000,
    });

    return {
      items,
      total: items.length,
      from: toIsoDate(fromDate),
      to: toIsoDate(toDate),
    };
  }
}
