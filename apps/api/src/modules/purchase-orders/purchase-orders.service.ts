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
  UserRole,
} from '@prisma/client';
import { csvFilename, toCsv } from '../../common/utils/csv.js';
import {
  addDaysUtc,
  computeExpectedDeliveryDate,
  toIsoDate,
} from '../../common/utils/delivery-date.js';
import { ZERO, round3, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { formatPoNumber } from '../../common/utils/po-number.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ProductParametersService } from '../product-parameters/product-parameters.service.js';
import { BusinessDateService } from '../system/business-date.service.js';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto.js';
import { QueryPurchaseOrdersDto } from './dto/query-purchase-orders.dto.js';

export { formatPoNumber };

function serializePoItem(
  item: {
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
  },
  params?: { leadTimeDays: number; shelfLifeDays: number; defaultExpiryDate: string },
) {
  const qtyDec = toDecimal(item.quantity);
  const recDec = toDecimal(item.receivedQuantity);
  const remDec = Prisma.Decimal.max(ZERO, qtyDec.sub(recDec));
  return {
    id: item.id,
    purchaseOrderId: item.purchaseOrderId,
    productId: item.productId,
    quantity: toNum3(qtyDec),
    ordered_quantity: toNum3(qtyDec),
    received_quantity: toNum3(recDec),
    remaining_quantity: toNum3(remDec),
    recommendation_id: item.recommendationId,
    product: item.product ? { ...item.product, family: item.product.category } : undefined,
    recommendation: item.recommendation ?? null,
    ...(params
      ? {
          lead_time_days: params.leadTimeDays,
          shelf_life_days: params.shelfLifeDays,
          default_expiry_date: params.defaultExpiryDate,
        }
      : {}),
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
        groups: [],
      };
    }

    const businessDate = await this.businessDateService.getBusinessDate();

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
      string,
      {
        store_id: number;
        store: { id: number; code: string; name: string; city: string };
        expected_delivery_date: string;
        lead_time_days: number;
        item_count: number;
        total_quantity: Prisma.Decimal;
        recommendation_ids: number[];
        recommendations: Array<{
          id: number;
          product_id: number;
          product: { id: number; sku: string; name: string; category: string; family: string };
          quantity: number;
          recommended_qty: number;
          final_qty: number | null;
          risk_flag: string;
          lead_time_days: number;
          expected_delivery_date: string;
        }>;
      }
    >();

    for (const rec of approved) {
      const qtyDec = round3(toDecimal(rec.finalQty ?? rec.recommendedQty));
      if (qtyDec.lte(ZERO)) {
        skippedZeroQtyCount += 1;
        continue;
      }

      const eff = await this.productParametersService.getEffectiveParameters(
        rec.productId,
        rec.storeId,
      );
      const deliveryDate = computeExpectedDeliveryDate(businessDate, eff.leadTimeDays);
      const deliveryDateStr = toIsoDate(deliveryDate);
      const groupKey = `${rec.storeId}|${deliveryDateStr}`;

      let group = grouped.get(groupKey);
      if (!group) {
        group = {
          store_id: rec.storeId,
          store: rec.store,
          expected_delivery_date: deliveryDateStr,
          lead_time_days: eff.leadTimeDays,
          item_count: 0,
          total_quantity: ZERO,
          recommendation_ids: [],
          recommendations: [],
        };
        grouped.set(groupKey, group);
      }

      group.item_count += 1;
      group.total_quantity = round3(group.total_quantity.add(qtyDec));
      group.recommendation_ids.push(rec.id);
      group.recommendations.push({
        id: rec.id,
        product_id: rec.productId,
        product: { ...rec.product, family: rec.product.category },
        quantity: toNum3(qtyDec),
        recommended_qty: toNum3(toDecimal(rec.recommendedQty)),
        final_qty: rec.finalQty !== null ? toNum3(toDecimal(rec.finalQty)) : null,
        risk_flag: rec.riskFlag,
        lead_time_days: eff.leadTimeDays,
        expected_delivery_date: deliveryDateStr,
      });
    }

    const groups = Array.from(grouped.values())
      .sort(
        (a, b) =>
          a.store_id - b.store_id ||
          a.expected_delivery_date.localeCompare(b.expected_delivery_date),
      )
      .map((g) => ({
        ...g,
        total_quantity: toNum3(g.total_quantity),
      }));

    return {
      run_id: latestRun.id,
      skipped_zero_qty_count: skippedZeroQtyCount,
      groups,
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

      const distinctDeliveryDates = new Map<string, Date>();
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
        const deliveryDate = computeExpectedDeliveryDate(businessDate, eff.leadTimeDays);
        distinctDeliveryDates.set(toIsoDate(deliveryDate), deliveryDate);

        itemsToCreate.push({
          productId: rec.productId,
          quantity: qtyDec,
          receivedQuantity: ZERO,
          recommendationId: rec.id,
        });
      }

      if (distinctDeliveryDates.size > 1) {
        const sortedDates = Array.from(distinctDeliveryDates.keys()).sort();
        throw new BadRequestException(
          `Recommendations have multiple expected delivery dates (${sortedDates.join(', ')}). Create a separate purchase order per delivery group from GET /purchase-orders/ready.`,
        );
      }

      const expectedDeliveryDate = Array.from(distinctDeliveryDates.values())[0];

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
        order_date: toIsoDate(created.orderDate),
        items: created.items.map((item) => serializePoItem(item)),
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
        lines_count: poItems.length,
        total_quantity: toNum3(totalQty),
        units_ordered: toNum3(totalQty),
        received_quantity: toNum3(receivedQty),
        units_received: toNum3(receivedQty),
        remaining_quantity: toNum3(remainingQty),
        order_date: toIsoDate(po.orderDate),
        expected_delivery_date: toIsoDate(po.expectedDeliveryDate),
        created_at: po.createdAt,
        created_by: po.createdByUser?.name ?? null,
      };
    });

    return { items, total, page, limit };
  }

  async exportCsv(
    query: QueryPurchaseOrdersDto,
    actor: { id: number; role: UserRole },
  ) {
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
      ...(actor.role === UserRole.purchasing_staff ? { createdBy: actor.id } : {}),
    };

    const [businessDate, rawItems] = await Promise.all([
      this.businessDateService.getBusinessDate(),
      this.prisma.purchaseOrder.findMany({
        where,
        take: 5000,
        orderBy: { id: 'desc' },
        include: {
          store: { select: { name: true } },
          createdByUser: { select: { name: true } },
          items: { select: { quantity: true, receivedQuantity: true } },
        },
      }),
    ]);

    const headers = [
      'Order',
      'Store',
      'Status',
      'Order date',
      'Expected delivery date',
      'Items',
      'Units ordered',
      'Units received',
      'Units remaining',
      'Created by',
    ];
    const rows = rawItems.map((po) => {
      let totalQty = ZERO;
      let receivedQty = ZERO;
      for (const it of po.items) {
        totalQty = totalQty.add(toDecimal(it.quantity));
        receivedQty = receivedQty.add(toDecimal(it.receivedQuantity));
      }
      const remainingQty = Prisma.Decimal.max(ZERO, totalQty.sub(receivedQty));
      return [
        formatPoNumber(po.id),
        po.store.name,
        po.status,
        toIsoDate(po.orderDate),
        toIsoDate(po.expectedDeliveryDate),
        po.items.length,
        toNum3(totalQty),
        toNum3(receivedQty),
        toNum3(remainingQty),
        po.createdByUser?.name ?? '',
      ];
    });

    return {
      filename: csvFilename('purchase-orders', toIsoDate(businessDate)),
      csv: toCsv(headers, rows),
    };
  }

  async findOne(id: number) {
    const businessDate = await this.businessDateService.getBusinessDate();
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
            batches: {
              orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                batchCode: true,
                quantityReceived: true,
                quantityOnHand: true,
                receivedAt: true,
                expiryDate: true,
                receivedByUser: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });
    if (!po) {
      throw new NotFoundException(`PurchaseOrder ${id} not found`);
    }

    const enrichedItems = await Promise.all(
      po.items.map(async (item) => {
        const eff = await this.productParametersService.getEffectiveParameters(
          item.productId,
          po.storeId,
        );
        const defaultExpiryDate = toIsoDate(addDaysUtc(businessDate, eff.shelfLifeDays));
        return serializePoItem(item, {
          leadTimeDays: eff.leadTimeDays,
          shelfLifeDays: eff.shelfLifeDays,
          defaultExpiryDate,
        });
      }),
    );

    const receipts = po.items
      .flatMap((item) =>
        item.batches.map((b) => ({
          id: b.id,
          batch_code: b.batchCode,
          purchase_order_item_id: item.id,
          product_id: item.productId,
          product: { ...item.product, family: item.product.category },
          quantity_received: toNum3(toDecimal(b.quantityReceived)),
          received_at: toIsoDate(b.receivedAt),
          expiry_date: toIsoDate(b.expiryDate),
          received_by: b.receivedByUser?.name ?? null,
          _sortTime: b.receivedAt.getTime(),
        })),
      )
      .sort((a, b) => a._sortTime - b._sortTime || a.id - b.id)
      .map(({ _sortTime: _ignored, ...rest }) => rest);

    return {
      ...po,
      po_number: formatPoNumber(po.id),
      order_date: toIsoDate(po.orderDate),
      expected_delivery_date: toIsoDate(po.expectedDeliveryDate),
      created_at: po.createdAt,
      created_by: po.createdByUser?.name ?? null,
      items: enrichedItems,
      receipts,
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
        order_date: toIsoDate(updated.orderDate),
        items: updated.items.map((item) => serializePoItem(item)),
      };
    });
  }
}
