import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ForecastRunStatus, Prisma, RecommendationStatus } from '@prisma/client';
import { csvFilename, toCsv } from '../../common/utils/csv.js';
import { toIsoDate } from '../../common/utils/delivery-date.js';
import { formatPoNumber } from '../../common/utils/po-number.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BusinessDateService } from '../system/business-date.service.js';
import { EditRecommendationDto } from './dto/edit-recommendation.dto.js';
import {
  QueryRecommendationsDto,
  RecommendationSortField,
} from './dto/query-recommendations.dto.js';
import { RejectRecommendationDto } from './dto/reject-recommendation.dto.js';

function buildOrderBy(
  sortBy?: RecommendationSortField,
  sortDir: 'asc' | 'desc' = 'asc',
): Prisma.ReplenishmentRecommendationOrderByWithRelationInput[] {
  switch (sortBy) {
    case 'store':
      return [{ store: { name: sortDir } }, { id: 'asc' }];
    case 'product':
      return [{ product: { name: sortDir } }, { id: 'asc' }];
    case 'in_stock':
      return [{ usableStock: sortDir }, { id: 'asc' }];
    case 'suggested_order':
      return [{ recommendedQty: sortDir }, { id: 'asc' }];
    case 'risk_flag':
      return [{ riskFlag: sortDir }, { id: 'asc' }];
    case 'status':
      return [{ status: sortDir }, { id: 'asc' }];
    default:
      return [{ riskFlag: 'asc' }, { id: 'asc' }];
  }
}

@Injectable()
export class RecommendationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
  ) {}

  async findAll(query: QueryRecommendationsDto) {
    let runId = query.run_id;
    if (runId === undefined) {
      const latest = await this.prisma.forecastRun.findFirst({
        where: { status: ForecastRunStatus.succeeded },
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      if (!latest) {
        return {
          items: [],
          total: 0,
          page: query.page ?? 1,
          limit: query.limit ?? 20,
          run_id: null,
        };
      }
      runId = latest.id;
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const q = query.q?.trim();

    const productFilter: Prisma.ProductWhereInput = {
      ...(query.family !== undefined ? { category: query.family } : {}),
      ...(q
        ? {
            OR: [{ sku: { contains: q } }, { name: { contains: q } }],
          }
        : {}),
    };

    const where: Prisma.ReplenishmentRecommendationWhereInput = {
      runId,
      ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
      ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.risk_flag !== undefined ? { riskFlag: query.risk_flag } : {}),
      ...(Object.keys(productFilter).length > 0 ? { product: productFilter } : {}),
    };

    const orderBy = buildOrderBy(query.sort_by, query.sort_dir ?? 'asc');

    const [rawItems, total] = await Promise.all([
      this.prisma.replenishmentRecommendation.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          store: { select: { id: true, code: true, name: true } },
          product: { select: { id: true, sku: true, name: true, category: true } },
          decidedByUser: { select: { id: true, name: true, email: true } },
          editedByUser: { select: { id: true, name: true, email: true } },
          purchaseOrderItem: { select: { purchaseOrderId: true } },
        },
      }),
      this.prisma.replenishmentRecommendation.count({ where }),
    ]);

    if (rawItems.length === 0) {
      return { items: [], total, page, limit, run_id: runId };
    }

    const storeIds = Array.from(new Set(rawItems.map((r) => r.storeId)));
    const productIds = Array.from(new Set(rawItems.map((r) => r.productId)));

    const forecasts = await this.prisma.demandForecast.findMany({
      where: {
        runId,
        storeId: { in: storeIds },
        productId: { in: productIds },
      },
      select: {
        storeId: true,
        productId: true,
        horizonDays: true,
        p10: true,
        p50: true,
        p90: true,
      },
    });

    const forecastsByPair = new Map<
      string,
      Array<{ horizonDays: number; p10: number; p50: number; p90: number }>
    >();
    for (const f of forecasts) {
      const key = `${f.storeId}|${f.productId}`;
      let list = forecastsByPair.get(key);
      if (!list) {
        list = [];
        forecastsByPair.set(key, list);
      }
      list.push({
        horizonDays: f.horizonDays,
        p10: Number(f.p10),
        p50: Number(f.p50),
        p90: Number(f.p90),
      });
    }

    const items = rawItems.map(({ purchaseOrderItem, ...rec }) => {
      const purchase_order_id = purchaseOrderItem?.purchaseOrderId ?? null;
      const pairForecasts = forecastsByPair.get(`${rec.storeId}|${rec.productId}`) ?? [];
      const cover = pairForecasts.filter((f) => f.horizonDays <= rec.coverDays);
      if (cover.length === 0) {
        return {
          ...rec,
          purchase_order_id,
          coverDemandP10: null,
          coverDemandP50: null,
          coverDemandP90: null,
        };
      }
      const p10Sum = cover.reduce((acc, f) => acc + f.p10, 0);
      const p50Sum = cover.reduce((acc, f) => acc + f.p50, 0);
      const p90Sum = cover.reduce((acc, f) => acc + f.p90, 0);
      return {
        ...rec,
        purchase_order_id,
        coverDemandP10: Number(p10Sum.toFixed(3)),
        coverDemandP50: Number(p50Sum.toFixed(3)),
        coverDemandP90: Number(p90Sum.toFixed(3)),
      };
    });

    return { items, total, page, limit, run_id: runId };
  }

  async findOne(id: number) {
    const rawRec = await this.prisma.replenishmentRecommendation.findUnique({
      where: { id },
      include: {
        store: { select: { id: true, code: true, name: true } },
        product: { select: { id: true, sku: true, name: true, category: true } },
        decidedByUser: { select: { id: true, name: true, email: true } },
        editedByUser: { select: { id: true, name: true, email: true } },
        purchaseOrderItem: { select: { purchaseOrderId: true } },
      },
    });
    if (!rawRec) {
      throw new NotFoundException(`ReplenishmentRecommendation ${id} not found`);
    }
    const { purchaseOrderItem, ...rec } = rawRec;
    const purchase_order_id = purchaseOrderItem?.purchaseOrderId ?? null;

    const forecasts = await this.prisma.demandForecast.findMany({
      where: {
        runId: rec.runId,
        storeId: rec.storeId,
        productId: rec.productId,
      },
      orderBy: { horizonDays: 'asc' },
    });

    const cover = forecasts.filter((f) => f.horizonDays <= rec.coverDays);
    const coverDemandP10 =
      cover.length > 0
        ? Number(cover.reduce((acc, f) => acc + Number(f.p10), 0).toFixed(3))
        : null;
    const coverDemandP50 =
      cover.length > 0
        ? Number(cover.reduce((acc, f) => acc + Number(f.p50), 0).toFixed(3))
        : null;
    const coverDemandP90 =
      cover.length > 0
        ? Number(cover.reduce((acc, f) => acc + Number(f.p90), 0).toFixed(3))
        : null;

    return {
      ...rec,
      purchase_order_id,
      coverDemandP10,
      coverDemandP50,
      coverDemandP90,
      forecasts,
    };
  }

  async approve(id: number, userId: number) {
    const rec = await this.prisma.replenishmentRecommendation.findUnique({
      where: { id },
    });
    if (!rec) {
      throw new NotFoundException(`ReplenishmentRecommendation ${id} not found`);
    }
    if (rec.status !== RecommendationStatus.pending) {
      throw new ConflictException(
        `Only pending recommendations can be approved (current status: ${rec.status})`,
      );
    }

    const latestRun = await this.prisma.forecastRun.findFirst({
      where: { status: ForecastRunStatus.succeeded },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    if (!latestRun || rec.runId !== latestRun.id) {
      throw new ConflictException('Cannot approve recommendation: run superseded');
    }

    return this.prisma.replenishmentRecommendation.update({
      where: { id },
      data: {
        status: RecommendationStatus.approved,
        decidedBy: userId,
        decidedAt: new Date(),
        finalQty: rec.finalQty ?? rec.recommendedQty,
      },
    });
  }

  async bulkApprove(ids: number[], userId: number) {
    const uniqueIds = Array.from(new Set(ids));

    return this.prisma.$transaction(async (tx) => {
      const latestRun = await tx.forecastRun.findFirst({
        where: { status: ForecastRunStatus.succeeded },
        orderBy: { id: 'desc' },
        select: { id: true },
      });

      const rows = await tx.replenishmentRecommendation.findMany({
        where: { id: { in: uniqueIds } },
        select: {
          id: true,
          runId: true,
          status: true,
          recommendedQty: true,
          finalQty: true,
        },
      });

      const rowById = new Map(rows.map((r) => [r.id, r]));
      const approved: number[] = [];
      const skipped: Array<{ id: number; reason: string }> = [];
      const now = new Date();

      for (const id of uniqueIds) {
        const rec = rowById.get(id);
        if (!rec) {
          skipped.push({ id, reason: 'Not found' });
          continue;
        }
        if (rec.status !== RecommendationStatus.pending) {
          skipped.push({ id, reason: `Already ${rec.status}` });
          continue;
        }
        if (!latestRun || rec.runId !== latestRun.id) {
          skipped.push({ id, reason: 'Run superseded' });
          continue;
        }

        await tx.replenishmentRecommendation.update({
          where: { id },
          data: {
            status: RecommendationStatus.approved,
            decidedBy: userId,
            decidedAt: now,
            finalQty: rec.finalQty ?? rec.recommendedQty,
          },
        });
        approved.push(id);
      }

      return { approved, skipped };
    });
  }

  async reject(id: number, dto: RejectRecommendationDto, userId: number) {
    const rec = await this.prisma.replenishmentRecommendation.findUnique({
      where: { id },
    });
    if (!rec) {
      throw new NotFoundException(`ReplenishmentRecommendation ${id} not found`);
    }
    if (rec.status !== RecommendationStatus.pending) {
      throw new ConflictException(
        `Only pending recommendations can be rejected (current status: ${rec.status})`,
      );
    }

    return this.prisma.replenishmentRecommendation.update({
      where: { id },
      data: {
        status: RecommendationStatus.rejected,
        decidedBy: userId,
        decidedAt: new Date(),
        decisionReason: dto.reason,
      },
    });
  }

  async edit(id: number, dto: EditRecommendationDto, userId: number) {
    const rec = await this.prisma.replenishmentRecommendation.findUnique({
      where: { id },
    });
    if (!rec) {
      throw new NotFoundException(`ReplenishmentRecommendation ${id} not found`);
    }
    if (rec.status !== RecommendationStatus.pending) {
      throw new ConflictException(
        `Only pending recommendations can be edited (current status: ${rec.status})`,
      );
    }

    return this.prisma.replenishmentRecommendation.update({
      where: { id },
      data: {
        finalQty: dto.quantity,
        editedBy: userId,
        editedAt: new Date(),
        decisionReason: dto.reason,
        status: RecommendationStatus.pending,
      },
    });
  }

  async exportCsv(query: QueryRecommendationsDto) {
    const businessDate = await this.businessDateService.getBusinessDate();
    const businessDateIso = toIsoDate(businessDate);
    const exportQuery: QueryRecommendationsDto = Object.assign(
      new QueryRecommendationsDto(),
      query,
      { page: 1, limit: 5000 },
    );
    const result = await this.findAll(exportQuery);
    const headers = [
      'Recommendation ID',
      'Date',
      'Store',
      'SKU',
      'Product',
      'Family',
      'In stock',
      'Suggested order',
      'Final qty',
      'Order up to',
      'Risk flag',
      'Status',
      'Purchase order',
      'Decision reason',
    ];
    const rows = result.items.map((r) => [
      r.id,
      toIsoDate(r.recommendationDate),
      r.store.name,
      r.product.sku,
      r.product.name,
      r.product.category,
      Number(r.usableStock),
      Number(r.recommendedQty),
      r.finalQty !== null ? Number(r.finalQty) : null,
      Number(r.orderUpToLevel),
      r.riskFlag,
      r.status,
      r.purchase_order_id !== null ? formatPoNumber(r.purchase_order_id) : '',
      r.decisionReason ?? '',
    ]);
    return {
      filename: csvFilename('recommendations', businessDateIso),
      csv: toCsv(headers, rows),
    };
  }
}
