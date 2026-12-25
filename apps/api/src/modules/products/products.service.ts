import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseOrderStatus, RecommendationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { QueryProductsDto } from './dto/query-products.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';

@Injectable()
export class ProductsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findAll(query: QueryProductsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ProductWhereInput = {
      ...(query.include_inactive ? {} : { isActive: true }),
      ...(query.family ? { category: query.family } : {}),
      ...(query.q
        ? {
            OR: [
              { sku: { contains: query.q } },
              { name: { contains: query.q } },
            ],
          }
        : {}),
    };

    const [rawItems, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: { id: 'asc' },
        include: {
          productParameters: {
            orderBy: [{ storeId: 'asc' }, { id: 'asc' }],
            include: {
              store: { select: { id: true, code: true, name: true, city: true } },
            },
          },
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    const items = rawItems.map(({ productParameters, ...product }) => ({
      ...product,
      default_parameters: productParameters.find((p) => p.storeId === null) ?? null,
      store_overrides: productParameters.filter((p) => p.storeId !== null),
    }));

    return { items, total, page, limit };
  }

  async findOne(id: number) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      throw new NotFoundException(`Product ${id} not found`);
    }
    const allParams = await this.prisma.productParameter.findMany({
      where: { productId: id },
      orderBy: [{ storeId: 'asc' }, { id: 'asc' }],
      include: {
        store: { select: { id: true, code: true, name: true, city: true } },
      },
    });
    return {
      ...product,
      default_parameters: allParams.find((p) => p.storeId === null) ?? null,
      store_overrides: allParams.filter((p) => p.storeId !== null),
    };
  }

  async create(dto: CreateProductDto) {
    const existing = await this.prisma.product.findUnique({
      where: { sku: dto.sku },
    });
    if (existing) {
      throw new ConflictException(`Product SKU "${dto.sku}" already exists`);
    }
    return this.prisma.product.create({
      data: {
        sku: dto.sku,
        name: dto.name,
        category: dto.category,
        isPerishable: dto.is_perishable ?? true,
        unit: dto.unit ?? 'unit',
        isActive: true,
      },
    });
  }

  private async assertCanDeactivateProduct(productId: number) {
    const [openPoLines, pendingRecs] = await Promise.all([
      this.prisma.purchaseOrderItem.count({
        where: {
          productId,
          purchaseOrder: {
            status: {
              in: [PurchaseOrderStatus.ordered, PurchaseOrderStatus.partially_received],
            },
          },
        },
      }),
      this.prisma.replenishmentRecommendation.count({
        where: {
          productId,
          status: RecommendationStatus.pending,
        },
      }),
    ]);

    if (openPoLines > 0 && pendingRecs > 0) {
      throw new ConflictException(
        `Cannot deactivate product: it has ${openPoLines} open purchase order ${openPoLines === 1 ? 'line' : 'lines'} and ${pendingRecs} pending ${pendingRecs === 1 ? 'recommendation' : 'recommendations'}. Complete or resolve them first.`,
      );
    }
    if (openPoLines > 0) {
      throw new ConflictException(
        `Cannot deactivate product: it has ${openPoLines} open purchase order ${openPoLines === 1 ? 'line' : 'lines'}. Receive or cancel open orders first.`,
      );
    }
    if (pendingRecs > 0) {
      throw new ConflictException(
        `Cannot deactivate product: it has ${pendingRecs} pending ${pendingRecs === 1 ? 'recommendation' : 'recommendations'}. Approve or reject them first.`,
      );
    }
  }

  async update(id: number, dto: UpdateProductDto) {
    const existingProduct = await this.findOne(id);
    if (dto.is_active === false && existingProduct.isActive) {
      await this.assertCanDeactivateProduct(id);
    }
    if (dto.sku !== undefined) {
      const existing = await this.prisma.product.findUnique({
        where: { sku: dto.sku },
      });
      if (existing && existing.id !== id) {
        throw new ConflictException(`Product SKU "${dto.sku}" already exists`);
      }
    }
    return this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.sku !== undefined ? { sku: dto.sku } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.is_perishable !== undefined ? { isPerishable: dto.is_perishable } : {}),
        ...(dto.unit !== undefined ? { unit: dto.unit } : {}),
        ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
      },
    });
  }

  async softDelete(id: number) {
    const existingProduct = await this.findOne(id);
    if (existingProduct.isActive) {
      await this.assertCanDeactivateProduct(id);
    }
    return this.prisma.product.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
