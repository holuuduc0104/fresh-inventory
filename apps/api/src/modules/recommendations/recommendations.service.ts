import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ForecastRunStatus, Prisma, RecommendationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EditRecommendationDto } from './dto/edit-recommendation.dto.js';
import { QueryRecommendationsDto } from './dto/query-recommendations.dto.js';
import { RejectRecommendationDto } from './dto/reject-recommendation.dto.js';

@Injectable()
export class RecommendationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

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

    const where: Prisma.ReplenishmentRecommendationWhereInput = {
      runId,
      ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
      ...(query.product_id !== undefined ? { productId: query.product_id } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.risk_flag !== undefined ? { riskFlag: query.risk_flag } : {}),
      ...(query.family !== undefined ? { product: { category: query.family } } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.replenishmentRecommendation.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ riskFlag: 'asc' }, { id: 'asc' }],
        include: {
          store: { select: { id: true, code: true, name: true } },
          product: { select: { id: true, sku: true, name: true, category: true } },
          decidedByUser: { select: { id: true, name: true, email: true } },
          editedByUser: { select: { id: true, name: true, email: true } },
        },
      }),
      this.prisma.replenishmentRecommendation.count({ where }),
    ]);

    return { items, total, page, limit, run_id: runId };
  }

  async findOne(id: number) {
    const rec = await this.prisma.replenishmentRecommendation.findUnique({
      where: { id },
      include: {
        store: { select: { id: true, code: true, name: true } },
        product: { select: { id: true, sku: true, name: true, category: true } },
        decidedByUser: { select: { id: true, name: true, email: true } },
        editedByUser: { select: { id: true, name: true, email: true } },
      },
    });
    if (!rec) {
      throw new NotFoundException(`ReplenishmentRecommendation ${id} not found`);
    }

    const forecasts = await this.prisma.demandForecast.findMany({
      where: {
        runId: rec.runId,
        storeId: rec.storeId,
        productId: rec.productId,
      },
      orderBy: { horizonDays: 'asc' },
    });

    return { ...rec, forecasts };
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
}
