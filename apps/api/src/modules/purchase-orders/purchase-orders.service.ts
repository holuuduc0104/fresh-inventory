import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ForecastRunStatus,
  Prisma,
  PurchaseOrderStatus,
  RecommendationStatus,
} from '@prisma/client';
import { ZERO, round3, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ProductParametersService } from '../product-parameters/product-parameters.service.js';
import { BusinessDateService } from '../system/business-date.service.js';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto.js';
import { QueryPurchaseOrdersDto } from './dto/query-purchase-orders.dto.js';

function addDaysUtc(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function formatPoNumber(id: number): string {
  return `PO-${String(id).padStart(6, '0')}`;
}

function serializePoItem(item: {
  id: number;
  purchaseOrderId: number;
  productId: number;
  quantity: Prisma.Decimal;
  receivedQuantity: Prisma.Decimal;
  recommendationId: number | null;
  createdAt: Date;
  updatedAt: Date;
  product?: { id: number; sku: string; name: string; category: string; unit?: string };
  recommendation?: {
    id: number;
    recommendedQty: Prisma.Decimal;
    finalQty: Prisma.Decimal | null;
    status: RecommendationStatus;
    riskFlag: string;
  } | null;
}) {
  const qtyDec = toDecimal(item.quantity);
  const recDec = toDecimal(item.receivedQuantity);
  const remDec = Prisma.Decimal.max(ZERO, qtyDec.sub(recDec));
  return {
    id: item.id,
    purchaseOrderId: item.purchaseOrderId,
    productId: item.productId,
    quantity: toNum3(qtyDec),
    received_quantity: toNum3(recDec),
    remaining_quantity: toNum3(remDec),
    recommendation_id: item.recommendationId,
    product: item.product,
    recommendation: item.recommendation ?? null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

@Injectable()
export class PurchaseOrdersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProductParametersService)
    private readonly productParametersService: ProductParametersService,
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
  ) {}

  async getReady() {
    const latestRun = await this.prisma.forecastRun.findFirst({
      where: { status: ForecastRunStatus.succeeded },
      orderBy: { id: 'desc' },
      select: { id: true },
    });

    if (!latestRun) {
      return {
        run_id: null,
        skipped_zero_qty_count: 0,
        stores: [],
      };
    }

    const approved = await this.prisma.replenishmentRecommendation.findMany({
      where: {
        runId: latestRun.id,
        status: RecommendationStatus.approved,
        purchaseOrderItem: null,
      },
      orderBy: [{ storeId: 'asc' }, { id: 'asc' }],
      include: {
        store: { select: { id: true, code: true, name: true, city: true } },
        product: { select: { id: true, sku: true, name: true, category: true } },
      },
    });

    let skippedZeroQtyCount = 0;
    const grouped = new Map<
      number,
      {
        store_id: number;
        store: { id: number; code: string; name: string; city: string };
        item_count: number;
        total_quantity: Prisma.Decimal;
        recommendations: Array<{
          id: number;
          product_id: number;
          product: { id: number; sku: string; name: string; category: string };
          quantity: number;
          risk_flag: string;
        }>;
      }
    >();

    for (const rec of approved) {
      const qtyDec = round3(toDecimal(rec.finalQty ?? rec.recommendedQty));
      if (qtyDec.lte(ZERO)) {
        skippedZeroQtyCount += 1;
        continue;
      }

      let group = grouped.get(rec.storeId);
      if (!group) {
        group = {
          store_id: rec.storeId,
          store: rec.store,
          item_count: 0,
          total_quantity: ZERO,
          recommendations: [],
        };
        grouped.set(rec.storeId, group);
      }

      group.item_count += 1;
      group.total_quantity = round3(group.total_quantity.add(qtyDec));
      group.recommendations.push({
        id: rec.id,
        product_id: rec.productId,
        product: rec.product,
        quantity: toNum3(qtyDec),
        risk_flag: rec.riskFlag,
      });
    }

    return {
      run_id: latestRun.id,
      skipped_zero_qty_count: skippedZeroQtyCount,
      stores: Array.from(grouped.values()).map((g) => ({
        ...g,
        total_quantity: toNum3(g.total_quantity),
      })),
    };
  }

  async create(dto: CreatePurchaseOrderDto, userId: number) {
    const uniqueRecIds = Array.from(new Set(dto.recommendation_ids));
    const businessDate = await this.businessDateService.getBusinessDate();

    return this.prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({ where: { id: dto.store_id } });
      if (!store) {
        throw new NotFoundException(`Store ${dto.store_id} not found`);
      }

      const latestRun = await tx.forecastRun.findFirst({
        where: { status: ForecastRunStatus.succeeded },
        orderBy: { id: 'desc' },
        select: { id: true },
      });

      const recs = await tx.replenishmentRecommendation.findMany({
        where: { id: { in: uniqueRecIds } },
        include: {
          purchaseOrderItem: { select: { id: true, purchaseOrderId: true } },
        },
      });

      const recById = new Map(recs.map((r) => [r.id, r]));
      const orderedRecs = uniqueRecIds.map((id) => {
        const rec = recById.get(id);
        if (!rec) {
          throw new NotFoundException(`ReplenishmentRecommendation ${id} not found`);
        }
        return rec;
      });

      let maxLeadTime = 1;
      const itemsToCreate: Array<{
        productId: number;
        quantity: Prisma.Decimal;
        receivedQuantity: Prisma.Decimal;
        recommendationId: number;
      }> = [];

      for (const rec of orderedRecs) {
        if (rec.storeId !== dto.store_id) {
          throw new BadRequestException(
            `Recommendation ${rec.id} belongs to store ${rec.storeId}, expected store ${dto.store_id}`,
          );
        }
        if (!latestRun || rec.runId !== latestRun.id) {
          throw new ConflictException(
            `Cannot create purchase order for recommendation ${rec.id}: run superseded`,
          );
        }
        if (rec.purchaseOrderItem) {
          throw new ConflictException(
            `Recommendation ${rec.id} is already attached to purchase order ${rec.purchaseOrderItem.purchaseOrderId}`,
          );
        }
        if (rec.status !== RecommendationStatus.approved) {
          throw new ConflictException(
            `Recommendation ${rec.id} must be approved before ordering (current status: ${rec.status})`,
          );
        }

        const qtyDec = round3(toDecimal(rec.finalQty ?? rec.recommendedQty));
        if (qtyDec.lte(ZERO)) {
          throw new BadRequestException(
            `Recommendation ${rec.id} has quantity 0 and cannot be ordered`,
          );
        }

        const eff = await this.productParametersService.getEffectiveParameters(
          rec.productId,
          rec.storeId,
        );
        if (eff.leadTimeDays > maxLeadTime) {
          maxLeadTime = eff.leadTimeDays;
        }

        itemsToCreate.push({
          productId: rec.productId,
          quantity: qtyDec,
          receivedQuantity: ZERO,
          recommendationId: rec.id,
        });
      }

      const expectedDeliveryDate = addDaysUtc(businessDate, maxLeadTime);

      const created = await tx.purchaseOrder.create({
        data: {
          storeId: dto.store_id,
          createdBy: userId,
          status: PurchaseOrderStatus.ordered,
          orderDate: businessDate,
          expectedDeliveryDate,
          items: {
            create: itemsToCreate,
          },
        },
        include: {
          store: { select: { id: true, code: true, name: true, city: true } },
          createdByUser: { select: { id: true, name: true, email: true } },
          items: {
            orderBy: { id: 'asc' },
            include: {
              product: { select: { id: true, sku: true, name: true, category: true, unit: true } },
              recommendation: {
                select: {
                  id: true,
                  recommendedQty: true,
                  finalQty: true,
                  status: true,
                  riskFlag: true,
                },
              },
            },
          },
        },
      });

      return {
        ...created,
        po_number: formatPoNumber(created.id),
        items: created.items.map(serializePoItem),
      };
    });
  }

  async findAll(query: QueryPurchaseOrdersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('from date must be on or before to date');
    }

    const orderDateFilter: Prisma.DateTimeFilter = {};
    if (query.from) {
      orderDateFilter.gte = new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`);
    }
    if (query.to) {
      orderDateFilter.lte = new Date(`${query.to.slice(0, 10)}T00:00:00.000Z`);
    }

    const where: Prisma.PurchaseOrderWhereInput = {
      ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.from || query.to ? { orderDate: orderDateFilter } : {}),
    };

    const [rawItems, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: { id: 'desc' },
        include: {
          store: { select: { id: true, code: true, name: true, city: true } },
          createdByUser: { select: { id: true, name: true, email: true } },
          items: {
            select: {
              quantity: true,
              receivedQuantity: true,
            },
          },
        },
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);

    const items = rawItems.map(({ items: poItems, ...po }) => {
      let totalQty = ZERO;
      let receivedQty = ZERO;
      for (const it of poItems) {
        totalQty = totalQty.add(toDecimal(it.quantity));
        receivedQty = receivedQty.add(toDecimal(it.receivedQuantity));
      }
      const remainingQty = Prisma.Decimal.max(ZERO, totalQty.sub(receivedQty));
      return {
        ...po,
        po_number: formatPoNumber(po.id),
        item_count: poItems.length,
        total_quantity: toNum3(totalQty),
        received_quantity: toNum3(receivedQty),
        remaining_quantity: toNum3(remainingQty),
      };
    });

    return { items, total, page, limit };
  }

  async findOne(id: number) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        store: { select: { id: true, code: true, name: true, city: true } },
        createdByUser: { select: { id: true, name: true, email: true } },
        items: {
          orderBy: { id: 'asc' },
          include: {
            product: { select: { id: true, sku: true, name: true, category: true, unit: true } },
            recommendation: {
              select: {
                id: true,
                recommendedQty: true,
                finalQty: true,
                status: true,
                riskFlag: true,
              },
            },
          },
        },
      },
    });
    if (!po) {
      throw new NotFoundException(`PurchaseOrder ${id} not found`);
    }

    return {
      ...po,
      po_number: formatPoNumber(po.id),
      items: po.items.map(serializePoItem),
    };
  }

  async cancel(id: number) {
    return this.prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findUnique({
        where: { id },
        include: {
          items: { select: { id: true, receivedQuantity: true } },
        },
      });
      if (!po) {
        throw new NotFoundException(`PurchaseOrder ${id} not found`);
      }
      if (po.status === PurchaseOrderStatus.cancelled) {
        throw new ConflictException(`PurchaseOrder ${id} is already cancelled`);
      }
      const hasReceived =
        po.status === PurchaseOrderStatus.partially_received ||
        po.status === PurchaseOrderStatus.received ||
        po.items.some((it) => toDecimal(it.receivedQuantity).gt(ZERO));

      if (hasReceived) {
        throw new ConflictException(
          `Cannot cancel purchase order ${id}: goods have already been received`,
        );
      }

      await tx.purchaseOrderItem.updateMany({
        where: { purchaseOrderId: id },
        data: { recommendationId: null },
      });

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: PurchaseOrderStatus.cancelled },
        include: {
          store: { select: { id: true, code: true, name: true, city: true } },
          createdByUser: { select: { id: true, name: true, email: true } },
          items: {
            orderBy: { id: 'asc' },
            include: {
              product: { select: { id: true, sku: true, name: true, category: true, unit: true } },
              recommendation: {
                select: {
                  id: true,
                  recommendedQty: true,
                  finalQty: true,
                  status: true,
                  riskFlag: true,
                },
              },
            },
          },
        },
      });

      return {
        ...updated,
        po_number: formatPoNumber(updated.id),
        items: updated.items.map(serializePoItem),
      };
    });
  }
}
