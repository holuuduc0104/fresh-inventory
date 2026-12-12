import crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { ZERO, round3, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { formatPoNumber } from '../../common/utils/po-number.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ProductParametersService } from '../product-parameters/product-parameters.service.js';
import { BusinessDateService } from '../system/business-date.service.js';
import {
  CreateGoodsReceiptDto,
  GoodsReceiptItemDto,
} from './dto/create-goods-receipt.dto.js';
import { QueryBatchesDto } from './dto/query-batches.dto.js';
import { QueryStockDto } from './dto/query-stock.dto.js';

function parseUtcDate(dateStr: string): Date {
  const isoDay = dateStr.slice(0, 10);
  return new Date(`${isoDay}T00:00:00.000Z`);
}

function addDaysUtc(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

@Injectable()
export class InventoryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProductParametersService)
    private readonly productParametersService: ProductParametersService,
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
  ) {}

  async createGoodsReceipts(dto: CreateGoodsReceiptDto, userId: number) {
    let items: GoodsReceiptItemDto[];
    if (dto.items && dto.items.length > 0) {
      items = dto.items;
    } else if (
      dto.store_id !== undefined &&
      dto.product_id !== undefined &&
      dto.quantity !== undefined
    ) {
      items = [
        {
          store_id: dto.store_id,
          product_id: dto.product_id,
          quantity: dto.quantity,
          received_date: dto.received_date,
          expiry_date: dto.expiry_date,
          purchase_order_item_id: dto.purchase_order_item_id,
        },
      ];
    } else {
      throw new BadRequestException(
        'Provide either items array or single-item fields (store_id, product_id, quantity)',
      );
    }

    const today = await this.businessDateService.getBusinessDate();

    return this.prisma.$transaction(async (tx) => {
      const created = [];
      const affectedPoIds = new Set<number>();

      for (const item of items) {
        const qtyDec = round3(toDecimal(item.quantity));
        if (qtyDec.lte(ZERO)) {
          throw new BadRequestException('Quantity must be greater than 0');
        }

        const effectiveParams = await this.productParametersService.getEffectiveParameters(
          item.product_id,
          item.store_id,
        );

        if (item.purchase_order_item_id !== undefined) {
          const poItem = await tx.purchaseOrderItem.findUnique({
            where: { id: item.purchase_order_item_id },
            include: { purchaseOrder: true },
          });
          if (!poItem) {
            throw new NotFoundException(
              `PurchaseOrderItem ${item.purchase_order_item_id} not found`,
            );
          }
          if (
            poItem.purchaseOrder.storeId !== item.store_id ||
            poItem.productId !== item.product_id
          ) {
            throw new BadRequestException(
              `PurchaseOrderItem ${item.purchase_order_item_id} does not match store ${item.store_id} and product ${item.product_id}`,
            );
          }
          if (
            poItem.purchaseOrder.status !== PurchaseOrderStatus.ordered &&
            poItem.purchaseOrder.status !== PurchaseOrderStatus.partially_received
          ) {
            throw new ConflictException(
              `Cannot receive against purchase order ${poItem.purchaseOrderId} with status ${poItem.purchaseOrder.status}`,
            );
          }

          const remaining = round3(
            toDecimal(poItem.quantity).sub(toDecimal(poItem.receivedQuantity)),
          );
          if (qtyDec.gt(remaining)) {
            throw new BadRequestException(
              `Quantity ${toNum3(qtyDec)} exceeds remaining quantity ${toNum3(remaining)} on purchase order item ${poItem.id}`,
            );
          }

          const nextReceived = round3(toDecimal(poItem.receivedQuantity).add(qtyDec));
          await tx.purchaseOrderItem.update({
            where: { id: poItem.id },
            data: { receivedQuantity: nextReceived },
          });
          affectedPoIds.add(poItem.purchaseOrderId);
        }

        const receivedAt = item.received_date ? parseUtcDate(item.received_date) : today;
        let expiryDate: Date;
        let expirySource: 'provided' | 'default_shelf_life';

        if (item.expiry_date) {
          expiryDate = parseUtcDate(item.expiry_date);
          expirySource = 'provided';
        } else {
          expiryDate = addDaysUtc(receivedAt, effectiveParams.shelfLifeDays);
          expirySource = 'default_shelf_life';
        }

        if (expiryDate.getTime() <= receivedAt.getTime()) {
          throw new BadRequestException('expiry_date must be strictly after received_date');
        }

        const stamp = receivedAt.toISOString().slice(0, 10).replace(/-/g, '');
        const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
        const batchCode = `B-${item.store_id}-${item.product_id}-${stamp}-${rand}`;

        const batch = await tx.inventoryBatch.create({
          data: {
            storeId: item.store_id,
            productId: item.product_id,
            batchCode,
            quantityReceived: qtyDec,
            quantityOnHand: qtyDec,
            receivedAt,
            expiryDate,
            purchaseOrderItemId: item.purchase_order_item_id ?? null,
            receivedBy: userId,
          },
        });

        created.push({
          ...batch,
          expiry_source: expirySource,
          parameter_source: effectiveParams.source,
        });
      }

      for (const poId of affectedPoIds) {
        const poItems = await tx.purchaseOrderItem.findMany({
          where: { purchaseOrderId: poId },
          select: { quantity: true, receivedQuantity: true },
        });
        const allReceived = poItems.every((it) =>
          toDecimal(it.receivedQuantity).gte(toDecimal(it.quantity)),
        );
        await tx.purchaseOrder.update({
          where: { id: poId },
          data: {
            status: allReceived
              ? PurchaseOrderStatus.received
              : PurchaseOrderStatus.partially_received,
          },
        });
      }

      return { items: created, count: created.length };
    });
  }

  async listBatches(query: QueryBatchesDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const today = await this.businessDateService.getBusinessDate();

    const where: Prisma.InventoryBatchWhereInput = {
      ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
      ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
      ...(query.include_empty ? {} : { quantityOnHand: { gt: 0 } }),
      ...(query.expiring_within_days !== undefined
        ? {
            expiryDate: {
              gt: today,
              lte: addDaysUtc(today, query.expiring_within_days),
            },
          }
        : {}),
    };

    const [rawItems, total] = await Promise.all([
      this.prisma.inventoryBatch.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
        include: {
          store: { select: { id: true, code: true, name: true, city: true } },
          product: { select: { id: true, sku: true, name: true, category: true } },
          purchaseOrderItem: { select: { id: true, purchaseOrderId: true } },
        },
      }),
      this.prisma.inventoryBatch.count({ where }),
    ]);

    const items = rawItems.map(({ purchaseOrderItem, ...b }) => {
      const purchaseOrderId = purchaseOrderItem?.purchaseOrderId ?? null;
      const poNumber = purchaseOrderId !== null ? formatPoNumber(purchaseOrderId) : null;
      const source =
        poNumber ?? (b.batchCode.startsWith('DEMO-') ? 'Demo stock' : 'Manual');
      return {
        ...b,
        purchase_order_id: purchaseOrderId,
        po_number: poNumber,
        source,
      };
    });

    return { items, total, page, limit };
  }

  async getStock(query: QueryStockDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const today = await this.businessDateService.getBusinessDate();
    const soonLimit = addDaysUtc(today, 2);
    const trimmedQ = query.q?.trim();

    const productFilter: Prisma.ProductWhereInput = {
      ...(query.family ? { category: query.family } : {}),
      ...(trimmedQ
        ? {
            OR: [{ sku: { contains: trimmedQ } }, { name: { contains: trimmedQ } }],
          }
        : {}),
    };

    const batches = await this.prisma.inventoryBatch.findMany({
      where: {
        quantityOnHand: { gt: 0 },
        ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
        ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
        ...(Object.keys(productFilter).length > 0 ? { product: productFilter } : {}),
      },
      orderBy: [{ storeId: 'asc' }, { productId: 'asc' }, { expiryDate: 'asc' }],
      include: {
        store: { select: { id: true, code: true, name: true, city: true } },
        product: { select: { id: true, sku: true, name: true, category: true } },
      },
    });

    type StockAgg = {
      store_id: number;
      product_id: number;
      store: { id: number; code: string; name: string; city: string };
      product: { id: number; sku: string; name: string; category: string };
      usable_quantity: number;
      expiring_soon_quantity: number;
      expired_on_shelf_quantity: number;
      batch_count: number;
      earliest_expiry_date: Date | null;
    };

    const grouped = new Map<string, StockAgg>();

    for (const b of batches) {
      const key = `${b.storeId}|${b.productId}`;
      let entry = grouped.get(key);
      if (!entry) {
        entry = {
          store_id: b.storeId,
          product_id: b.productId,
          store: b.store,
          product: b.product,
          usable_quantity: 0,
          expiring_soon_quantity: 0,
          expired_on_shelf_quantity: 0,
          batch_count: 0,
          earliest_expiry_date: null,
        };
        grouped.set(key, entry);
      }

      const qty = Number(b.quantityOnHand);
      entry.batch_count += 1;

      if (b.expiryDate.getTime() <= today.getTime()) {
        entry.expired_on_shelf_quantity += qty;
      } else {
        entry.usable_quantity += qty;
        if (b.expiryDate.getTime() <= soonLimit.getTime()) {
          entry.expiring_soon_quantity += qty;
        }
        if (
          entry.earliest_expiry_date === null ||
          b.expiryDate.getTime() < entry.earliest_expiry_date.getTime()
        ) {
          entry.earliest_expiry_date = b.expiryDate;
        }
      }
    }

    const allItems = Array.from(grouped.values()).map((e) => ({
      ...e,
      usable_quantity: Number(e.usable_quantity.toFixed(3)),
      expiring_soon_quantity: Number(e.expiring_soon_quantity.toFixed(3)),
      expired_on_shelf_quantity: Number(e.expired_on_shelf_quantity.toFixed(3)),
    }));

    const total = allItems.length;
    const start = (page - 1) * limit;
    const items = allItems.slice(start, start + limit);

    return { items, total, page, limit };
  }
}
