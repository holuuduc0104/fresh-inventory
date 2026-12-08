import crypto from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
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

      for (const item of items) {
        if (item.quantity <= 0) {
          throw new BadRequestException('Quantity must be greater than 0');
        }

        const effectiveParams = await this.productParametersService.getEffectiveParameters(
          item.product_id,
          item.store_id,
        );

        if (item.purchase_order_item_id !== undefined) {
          const poItem = await tx.purchaseOrderItem.findUnique({
            where: { id: item.purchase_order_item_id },
          });
          if (!poItem) {
            throw new NotFoundException(
              `PurchaseOrderItem ${item.purchase_order_item_id} not found`,
            );
          }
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
            quantityReceived: item.quantity,
            quantityOnHand: item.quantity,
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
              gte: today,
              lte: addDaysUtc(today, query.expiring_within_days),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.inventoryBatch.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
        include: {
          store: { select: { id: true, code: true, name: true } },
          product: { select: { id: true, sku: true, name: true, category: true } },
        },
      }),
      this.prisma.inventoryBatch.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getStock(query: QueryStockDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const today = await this.businessDateService.getBusinessDate();
    const soonLimit = addDaysUtc(today, 2);

    const batches = await this.prisma.inventoryBatch.findMany({
      where: {
        quantityOnHand: { gt: 0 },
        ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
        ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
      },
      orderBy: [{ storeId: 'asc' }, { productId: 'asc' }, { expiryDate: 'asc' }],
      include: {
        store: { select: { id: true, code: true, name: true } },
        product: { select: { id: true, sku: true, name: true, category: true } },
      },
    });

    type StockAgg = {
      store_id: number;
      product_id: number;
      store: { id: number; code: string; name: string };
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

      if (b.expiryDate.getTime() < today.getTime()) {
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
