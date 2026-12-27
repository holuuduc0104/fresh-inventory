import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreateProductParameterDto } from './dto/create-product-parameter.dto.js';
import { QueryProductParametersDto } from './dto/query-product-parameters.dto.js';
import { UpdateProductParameterDto } from './dto/update-product-parameter.dto.js';

@Injectable()
export class ProductParametersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findAll(query: QueryProductParametersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ProductParameterWhereInput = {
      ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
      ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.productParameter.findMany({
        where,
        skip,
        take: limit,
        orderBy: { id: 'asc' },
      }),
      this.prisma.productParameter.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  /**
   * Resolve effective operational parameters for a (productId, storeId) pair.
   * Store-specific override takes precedence over the product default (storeId = null).
   */
  async getEffectiveParameters(productId: number, storeId: number) {
    const [product, store] = await Promise.all([
      this.prisma.product.findUnique({ where: { id: productId } }),
      this.prisma.store.findUnique({ where: { id: storeId } }),
    ]);
    if (!product) {
      throw new NotFoundException(`Product ${productId} not found`);
    }
    if (!store) {
      throw new NotFoundException(`Store ${storeId} not found`);
    }

    const storeOverride = await this.prisma.productParameter.findFirst({
      where: { productId, storeId },
    });
    if (storeOverride) {
      return {
        ...storeOverride,
        source: 'store' as const,
      };
    }

    const defaultParam = await this.prisma.productParameter.findFirst({
      where: { productId, storeId: null },
    });
    if (defaultParam) {
      return {
        ...defaultParam,
        source: 'default' as const,
      };
    }

    throw new NotFoundException(
      `No product parameters found for product ${productId} and store ${storeId}`,
    );
  }

  async create(dto: CreateProductParameterDto) {
    const storeId = dto.store_id ?? null;

    const product = await this.prisma.product.findUnique({
      where: { id: dto.product_id },
    });
    if (!product) {
      throw new NotFoundException(`Product ${dto.product_id} not found`);
    }

    if (storeId !== null) {
      const store = await this.prisma.store.findUnique({
        where: { id: storeId },
      });
      if (!store) {
        throw new NotFoundException(`Store ${storeId} not found`);
      }
    }

    const existing = await this.prisma.productParameter.findFirst({
      where: { productId: dto.product_id, storeId },
    });
    if (existing) {
      throw new ConflictException(
        `Product parameters already exist for product ${dto.product_id} and store ${storeId ?? 'default'}`,
      );
    }

    return this.prisma.productParameter.create({
      data: {
        productId: dto.product_id,
        storeId,
        leadTimeDays: dto.lead_time_days,
        shelfLifeDays: dto.shelf_life_days,
        shortageCost: dto.shortage_cost,
        wasteCost: dto.waste_cost,
        orderMultiple: dto.order_multiple,
      },
    });
  }

  async update(id: number, dto: UpdateProductParameterDto) {
    const existing = await this.prisma.productParameter.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`ProductParameter ${id} not found`);
    }
    return this.prisma.productParameter.update({
      where: { id },
      data: {
        ...(dto.lead_time_days !== undefined ? { leadTimeDays: dto.lead_time_days } : {}),
        ...(dto.shelf_life_days !== undefined ? { shelfLifeDays: dto.shelf_life_days } : {}),
        ...(dto.shortage_cost !== undefined ? { shortageCost: dto.shortage_cost } : {}),
        ...(dto.waste_cost !== undefined ? { wasteCost: dto.waste_cost } : {}),
        ...(dto.order_multiple !== undefined ? { orderMultiple: dto.order_multiple } : {}),
      },
    });
  }

  async removeOverride(id: number) {
    const existing = await this.prisma.productParameter.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`ProductParameter ${id} not found`);
    }
    if (existing.storeId === null) {
      throw new BadRequestException('Cannot delete default product parameters');
    }
    await this.prisma.productParameter.delete({ where: { id } });
    return { deleted: true, id };
  }
}
