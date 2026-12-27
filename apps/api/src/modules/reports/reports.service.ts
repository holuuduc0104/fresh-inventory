import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ForecastRunStatus, Prisma, RecommendationStatus } from '@prisma/client';
import { csvFilename, toCsv } from '../../common/utils/csv.js';
import { ZERO, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { toIsoDate } from '../../common/utils/delivery-date.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BusinessDateService } from '../system/business-date.service.js';
import { QueryReportsDto } from './dto/query-reports.dto.js';

function validateDateRange(query: QueryReportsDto) {
  if (
    query.date_from &&
    query.date_to &&
    query.date_from.slice(0, 10) > query.date_to.slice(0, 10)
  ) {
    throw new BadRequestException('date_from must be on or before date_to');
  }
}

function buildDateFilter(query: QueryReportsDto): Prisma.DateTimeFilter | undefined {
  if (!query.date_from && !query.date_to) return undefined;
  const filter: Prisma.DateTimeFilter = {};
  if (query.date_from) {
    filter.gte = new Date(`${query.date_from.slice(0, 10)}T00:00:00.000Z`);
  }
  if (query.date_to) {
    filter.lte = new Date(`${query.date_to.slice(0, 10)}T00:00:00.000Z`);
  }
  return filter;
}

function round2(d: Prisma.Decimal): number {
  return Number(d.toDecimalPlaces(2).toFixed(2));
}

function round4(d: Prisma.Decimal): number {
  return Number(d.toDecimalPlaces(4).toFixed(4));
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
  ) {}

  async getDailyPerformance(query: QueryReportsDto) {
    validateDateRange(query);
    const businessDate = await this.businessDateService.getBusinessDate();
    const businessDateIso = toIsoDate(businessDate);
    const dateFilter = buildDateFilter(query);

    const [closings, allParams] = await Promise.all([
      this.prisma.dailyClosing.findMany({
        where: {
          ...(dateFilter ? { businessDate: dateFilter } : {}),
          ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
          ...(query.family ? { product: { category: query.family } } : {}),
        },
        orderBy: [{ businessDate: 'asc' }, { storeId: 'asc' }, { productId: 'asc' }],
      }),
      this.prisma.productParameter.findMany({
        select: {
          productId: true,
          storeId: true,
          shortageCost: true,
          wasteCost: true,
        },
      }),
    ]);

    const overrideCostMap = new Map<
      string,
      { shortage: Prisma.Decimal; waste: Prisma.Decimal }
    >();
    const defaultCostMap = new Map<
      number,
      { shortage: Prisma.Decimal; waste: Prisma.Decimal }
    >();
    for (const p of allParams) {
      const entry = {
        shortage: toDecimal(p.shortageCost),
        waste: toDecimal(p.wasteCost),
      };
      if (p.storeId !== null) {
        overrideCostMap.set(`${p.productId}|${p.storeId}`, entry);
      } else {
        defaultCostMap.set(p.productId, entry);
      }
    }

    let totalSales = ZERO;
    let totalFulfilled = ZERO;
    let totalLost = ZERO;
    let totalExpired = ZERO;
    let totalReceived = ZERO;
    let totalShortageCost = ZERO;
    let totalWasteCost = ZERO;
    let initialOpeningTotal = ZERO;
    const seenPairs = new Set<string>();

    const byDate = new Map<
      string,
      {
        business_date: string;
        sales: Prisma.Decimal;
        fulfilled: Prisma.Decimal;
        lost: Prisma.Decimal;
        expired: Prisma.Decimal;
        received: Prisma.Decimal;
        availableBase: Prisma.Decimal;
        shortageCost: Prisma.Decimal;
        wasteCost: Prisma.Decimal;
      }
    >();

    for (const row of closings) {
      const dateStr = toIsoDate(row.businessDate);
      const pairKey = `${row.storeId}|${row.productId}`;
      const sales = toDecimal(row.salesUnits);
      const fulfilled = toDecimal(row.fulfilledUnits);
      const lost = toDecimal(row.lostUnits);
      const expired = toDecimal(row.expiredUnits);
      const received = toDecimal(row.receivedUnits);
      const closing = toDecimal(row.closingStock);
      const opening = Prisma.Decimal.max(
        ZERO,
        closing.add(fulfilled).add(expired).sub(received),
      );
      const dayAvailable = opening.add(received);

      const costs = overrideCostMap.get(`${row.productId}|${row.storeId}`) ??
        defaultCostMap.get(row.productId) ?? { shortage: ZERO, waste: ZERO };
      const rowShortageCost = lost.mul(costs.shortage);
      const rowWasteCost = expired.mul(costs.waste);

      totalSales = totalSales.add(sales);
      totalFulfilled = totalFulfilled.add(fulfilled);
      totalLost = totalLost.add(lost);
      totalExpired = totalExpired.add(expired);
      totalReceived = totalReceived.add(received);
      totalShortageCost = totalShortageCost.add(rowShortageCost);
      totalWasteCost = totalWasteCost.add(rowWasteCost);

      if (!seenPairs.has(pairKey)) {
        seenPairs.add(pairKey);
        initialOpeningTotal = initialOpeningTotal.add(opening);
      }

      let d = byDate.get(dateStr);
      if (!d) {
        d = {
          business_date: dateStr,
          sales: ZERO,
          fulfilled: ZERO,
          lost: ZERO,
          expired: ZERO,
          received: ZERO,
          availableBase: ZERO,
          shortageCost: ZERO,
          wasteCost: ZERO,
        };
        byDate.set(dateStr, d);
      }
      d.sales = d.sales.add(sales);
      d.fulfilled = d.fulfilled.add(fulfilled);
      d.lost = d.lost.add(lost);
      d.expired = d.expired.add(expired);
      d.received = d.received.add(received);
      d.availableBase = d.availableBase.add(dayAvailable);
      d.shortageCost = d.shortageCost.add(rowShortageCost);
      d.wasteCost = d.wasteCost.add(rowWasteCost);
    }

    let runningCost = ZERO;
    const days = Array.from(byDate.values()).map((d) => {
      const dailyCost = d.shortageCost.add(d.wasteCost);
      runningCost = runningCost.add(dailyCost);
      const fillRate = d.sales.gt(ZERO) ? round4(d.fulfilled.div(d.sales)) : 1;
      const wasteRate = d.availableBase.gt(ZERO)
        ? round4(d.expired.div(d.availableBase))
        : 0;
      return {
        business_date: d.business_date,
        sales_units: toNum3(d.sales),
        fulfilled_units: toNum3(d.fulfilled),
        lost_units: toNum3(d.lost),
        expired_units: toNum3(d.expired),
        received_units: toNum3(d.received),
        fill_rate: fillRate,
        waste_rate: wasteRate,
        shortage_cost: round2(d.shortageCost),
        waste_cost: round2(d.wasteCost),
        daily_cost: round2(dailyCost),
        cumulative_cost: round2(runningCost),
      };
    });

    const periodAvailable = initialOpeningTotal.add(totalReceived);
    return {
      business_date: businessDateIso,
      totals: {
        days_count: days.length,
        sales_units: toNum3(totalSales),
        fulfilled_units: toNum3(totalFulfilled),
        lost_units: toNum3(totalLost),
        expired_units: toNum3(totalExpired),
        received_units: toNum3(totalReceived),
        fill_rate: totalSales.gt(ZERO) ? round4(totalFulfilled.div(totalSales)) : 1,
        waste_rate: periodAvailable.gt(ZERO)
          ? round4(totalExpired.div(periodAvailable))
          : 0,
        shortage_cost: round2(totalShortageCost),
        waste_cost: round2(totalWasteCost),
        total_cost: round2(totalShortageCost.add(totalWasteCost)),
      },
      days,
    };
  }

  async getForecastAccuracy(query: QueryReportsDto) {
    validateDateRange(query);
    const businessDate = await this.businessDateService.getBusinessDate();
    const businessDateIso = toIsoDate(businessDate);
    const ruleNote =
      'For each item, store, target date, and horizon, the latest succeeded forecast run is compared against actual sales on closed days.';

    const rangeFilter = buildDateFilter(query);
    const closedDateFilter: Prisma.DateTimeFilter = {
      ...rangeFilter,
      lte: businessDate,
    };

    const closedDateRows = await this.prisma.dailyClosing.findMany({
      where: {
        businessDate: closedDateFilter,
        ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
      },
      distinct: ['businessDate'],
      orderBy: { businessDate: 'asc' },
      select: { businessDate: true },
    });

    if (closedDateRows.length === 0) {
      return {
        business_date: businessDateIso,
        closed_days_count: 0,
        evaluated_rows: 0,
        rule_note: ruleNote,
        overall: {
          wape: null,
          coverage: null,
          total_actual: 0,
          total_abs_error: 0,
          rows: 0,
        },
        by_family: [],
        by_horizon: [],
      };
    }

    const closedDates = closedDateRows.map((r) => r.businessDate);

    const [forecasts, salesRows] = await Promise.all([
      this.prisma.demandForecast.findMany({
        where: {
          targetDate: { in: closedDates },
          run: { status: ForecastRunStatus.succeeded },
          ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
          ...(query.family ? { product: { category: query.family } } : {}),
        },
        orderBy: [{ runId: 'desc' }, { id: 'desc' }],
        select: {
          runId: true,
          storeId: true,
          productId: true,
          targetDate: true,
          horizonDays: true,
          p10: true,
          p50: true,
          p90: true,
          product: { select: { category: true } },
        },
      }),
      this.prisma.salesHistory.findMany({
        where: {
          saleDate: { in: closedDates },
          ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
          ...(query.family ? { product: { category: query.family } } : {}),
        },
        select: {
          storeId: true,
          productId: true,
          saleDate: true,
          unitSales: true,
        },
      }),
    ]);

    const salesMap = new Map<string, Prisma.Decimal>();
    for (const s of salesRows) {
      salesMap.set(
        `${s.storeId}|${s.productId}|${toIsoDate(s.saleDate)}`,
        toDecimal(s.unitSales),
      );
    }

    const deduped = new Map<string, (typeof forecasts)[number]>();
    for (const fc of forecasts) {
      const key = `${fc.storeId}|${fc.productId}|${toIsoDate(fc.targetDate)}|${fc.horizonDays}`;
      if (!deduped.has(key)) {
        deduped.set(key, fc);
      }
    }

    interface AccBucket {
      actual: Prisma.Decimal;
      absErr: Prisma.Decimal;
      covered: number;
      rows: number;
    }

    const overall: AccBucket = {
      actual: ZERO,
      absErr: ZERO,
      covered: 0,
      rows: 0,
    };
    const byFamily = new Map<string, AccBucket>();
    const byHorizon = new Map<number, AccBucket>();

    for (const fc of deduped.values()) {
      const actual =
        salesMap.get(`${fc.storeId}|${fc.productId}|${toIsoDate(fc.targetDate)}`) ?? ZERO;
      const p10 = toDecimal(fc.p10);
      const p50 = toDecimal(fc.p50);
      const p90 = toDecimal(fc.p90);
      const absErr = actual.sub(p50).abs();
      const inInterval = actual.gte(p10) && actual.lte(p90) ? 1 : 0;

      overall.actual = overall.actual.add(actual);
      overall.absErr = overall.absErr.add(absErr);
      overall.covered += inInterval;
      overall.rows += 1;

      const fam = fc.product.category;
      let famBucket = byFamily.get(fam);
      if (!famBucket) {
        famBucket = { actual: ZERO, absErr: ZERO, covered: 0, rows: 0 };
        byFamily.set(fam, famBucket);
      }
      famBucket.actual = famBucket.actual.add(actual);
      famBucket.absErr = famBucket.absErr.add(absErr);
      famBucket.covered += inInterval;
      famBucket.rows += 1;

      const h = fc.horizonDays;
      let hBucket = byHorizon.get(h);
      if (!hBucket) {
        hBucket = { actual: ZERO, absErr: ZERO, covered: 0, rows: 0 };
        byHorizon.set(h, hBucket);
      }
      hBucket.actual = hBucket.actual.add(actual);
      hBucket.absErr = hBucket.absErr.add(absErr);
      hBucket.covered += inInterval;
      hBucket.rows += 1;
    }

    const finalize = (b: AccBucket) => ({
      rows: b.rows,
      total_actual: toNum3(b.actual),
      total_abs_error: toNum3(b.absErr),
      wape: b.actual.gt(ZERO) ? round4(b.absErr.div(b.actual)) : null,
      coverage: b.rows > 0 ? round4(toDecimal(b.covered).div(b.rows)) : null,
    });

    return {
      business_date: businessDateIso,
      closed_days_count: closedDateRows.length,
      evaluated_rows: overall.rows,
      rule_note: ruleNote,
      overall: finalize(overall),
      by_family: Array.from(byFamily.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([family, bucket]) => ({
          family,
          ...finalize(bucket),
        })),
      by_horizon: Array.from(byHorizon.entries())
        .sort(([a], [b]) => a - b)
        .map(([horizon_days, bucket]) => ({
          horizon_days,
          ...finalize(bucket),
        })),
    };
  }

  async getRecommendationDecisions(query: QueryReportsDto) {
    validateDateRange(query);
    const businessDate = await this.businessDateService.getBusinessDate();
    const businessDateIso = toIsoDate(businessDate);
    const dateFilter = buildDateFilter(query);

    const recs = await this.prisma.replenishmentRecommendation.findMany({
      where: {
        ...(dateFilter ? { recommendationDate: dateFilter } : {}),
        ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
        ...(query.family ? { product: { category: query.family } } : {}),
      },
      include: {
        product: { select: { category: true } },
        decidedByUser: { select: { id: true, name: true, role: true } },
        editedByUser: { select: { id: true, name: true, role: true } },
      },
    });

    const byStatus: Record<RecommendationStatus, number> = {
      pending: 0,
      approved: 0,
      edited: 0,
      rejected: 0,
      superseded: 0,
    };

    let editedCount = 0;
    let deltaSum = ZERO;
    let absDeltaSum = ZERO;

    const userMap = new Map<
      number,
      {
        user_id: number;
        name: string;
        role: string;
        approved: number;
        rejected: number;
        edited: number;
        deltaSum: Prisma.Decimal;
      }
    >();

    const familyMap = new Map<
      string,
      {
        family: string;
        total: number;
        approved: number;
        rejected: number;
        pending: number;
        superseded: number;
        edited: number;
        deltaSum: Prisma.Decimal;
      }
    >();

    const ensureUser = (u: { id: number; name: string; role: string }) => {
      let entry = userMap.get(u.id);
      if (!entry) {
        entry = {
          user_id: u.id,
          name: u.name,
          role: u.role,
          approved: 0,
          rejected: 0,
          edited: 0,
          deltaSum: ZERO,
        };
        userMap.set(u.id, entry);
      }
      return entry;
    };

    for (const rec of recs) {
      byStatus[rec.status] += 1;

      const recQty = toDecimal(rec.recommendedQty);
      const finalQty = rec.finalQty !== null ? toDecimal(rec.finalQty) : null;
      const isEdited =
        rec.status === RecommendationStatus.edited ||
        rec.editedAt !== null ||
        (finalQty !== null && !finalQty.eq(recQty));
      const delta = isEdited && finalQty !== null ? finalQty.sub(recQty) : ZERO;

      if (isEdited) {
        editedCount += 1;
        deltaSum = deltaSum.add(delta);
        absDeltaSum = absDeltaSum.add(delta.abs());
      }

      if (rec.decidedByUser) {
        const uEntry = ensureUser(rec.decidedByUser);
        if (rec.status === RecommendationStatus.approved) uEntry.approved += 1;
        if (rec.status === RecommendationStatus.rejected) uEntry.rejected += 1;
      }
      if (isEdited && rec.editedByUser) {
        const uEntry = ensureUser(rec.editedByUser);
        uEntry.edited += 1;
        uEntry.deltaSum = uEntry.deltaSum.add(delta);
      }

      const fam = rec.product.category;
      let fEntry = familyMap.get(fam);
      if (!fEntry) {
        fEntry = {
          family: fam,
          total: 0,
          approved: 0,
          rejected: 0,
          pending: 0,
          superseded: 0,
          edited: 0,
          deltaSum: ZERO,
        };
        familyMap.set(fam, fEntry);
      }
      fEntry.total += 1;
      if (rec.status === RecommendationStatus.approved) fEntry.approved += 1;
      if (rec.status === RecommendationStatus.rejected) fEntry.rejected += 1;
      if (rec.status === RecommendationStatus.pending) fEntry.pending += 1;
      if (rec.status === RecommendationStatus.superseded) fEntry.superseded += 1;
      if (isEdited) {
        fEntry.edited += 1;
        fEntry.deltaSum = fEntry.deltaSum.add(delta);
      }
    }

    byStatus.edited = editedCount;
    const decidedCount = byStatus.approved + byStatus.rejected;

    return {
      business_date: businessDateIso,
      total_recommendations: recs.length,
      decided_count: decidedCount,
      acceptance_rate:
        decidedCount > 0 ? round4(toDecimal(byStatus.approved).div(decidedCount)) : null,
      edited_count: editedCount,
      avg_qty_delta:
        editedCount > 0 ? toNum3(deltaSum.div(editedCount)) : null,
      avg_abs_qty_delta:
        editedCount > 0 ? toNum3(absDeltaSum.div(editedCount)) : null,
      by_status: byStatus,
      by_user: Array.from(userMap.values())
        .sort(
          (a, b) =>
            b.approved + b.rejected + b.edited - (a.approved + a.rejected + a.edited) ||
            a.name.localeCompare(b.name),
        )
        .map((u) => ({
          user_id: u.user_id,
          name: u.name,
          role: u.role,
          approved: u.approved,
          rejected: u.rejected,
          edited: u.edited,
          avg_qty_delta:
            u.edited > 0 ? toNum3(u.deltaSum.div(u.edited)) : null,
        })),
      by_family: Array.from(familyMap.values())
        .sort((a, b) => a.family.localeCompare(b.family))
        .map((f) => {
          const famDecided = f.approved + f.rejected;
          return {
            family: f.family,
            total: f.total,
            approved: f.approved,
            edited: f.edited,
            rejected: f.rejected,
            pending: f.pending,
            superseded: f.superseded,
            acceptance_rate:
              famDecided > 0 ? round4(toDecimal(f.approved).div(famDecided)) : null,
            avg_qty_delta:
              f.edited > 0 ? toNum3(f.deltaSum.div(f.edited)) : null,
          };
        }),
    };
  }

  async exportDailyPerformanceCsv(query: QueryReportsDto) {
    const report = await this.getDailyPerformance(query);
    const headers = [
      'Business date',
      'Sales units',
      'Fulfilled units',
      'Lost units',
      'Expired units',
      'Received units',
      'Fill rate',
      'Waste rate',
      'Shortage cost',
      'Waste cost',
      'Daily cost',
      'Cumulative cost',
    ];
    const rows = report.days.map((d) => [
      d.business_date,
      d.sales_units,
      d.fulfilled_units,
      d.lost_units,
      d.expired_units,
      d.received_units,
      d.fill_rate,
      d.waste_rate,
      d.shortage_cost,
      d.waste_cost,
      d.daily_cost,
      d.cumulative_cost,
    ]);
    return {
      filename: csvFilename('daily-performance', report.business_date),
      csv: toCsv(headers, rows),
    };
  }

  async exportForecastAccuracyCsv(query: QueryReportsDto) {
    const report = await this.getForecastAccuracy(query);
    const headers = [
      'Scope type',
      'Scope',
      'Rows',
      'Total actual',
      'Total absolute error',
      'WAPE',
      'P10-P90 coverage',
    ];
    const rows = [
      [
        'overall',
        'All items',
        report.overall.rows,
        report.overall.total_actual,
        report.overall.total_abs_error,
        report.overall.wape,
        report.overall.coverage,
      ],
      ...report.by_family.map((f) => [
        'family',
        f.family,
        f.rows,
        f.total_actual,
        f.total_abs_error,
        f.wape,
        f.coverage,
      ]),
      ...report.by_horizon.map((h) => [
        'horizon',
        `Day ${h.horizon_days}`,
        h.rows,
        h.total_actual,
        h.total_abs_error,
        h.wape,
        h.coverage,
      ]),
    ];
    return {
      filename: csvFilename('forecast-accuracy', report.business_date),
      csv: toCsv(headers, rows),
    };
  }

  async exportRecommendationDecisionsCsv(query: QueryReportsDto) {
    const report = await this.getRecommendationDecisions(query);
    const headers = [
      'Family',
      'Total',
      'Approved',
      'Edited',
      'Rejected',
      'Pending',
      'Superseded',
      'Acceptance rate',
      'Average qty delta',
    ];
    const rows = [
      ...report.by_family.map((f) => [
        f.family,
        f.total,
        f.approved,
        f.edited,
        f.rejected,
        f.pending,
        f.superseded,
        f.acceptance_rate,
        f.avg_qty_delta,
      ]),
      [
        'Overall',
        report.total_recommendations,
        report.by_status.approved,
        report.edited_count,
        report.by_status.rejected,
        report.by_status.pending,
        report.by_status.superseded,
        report.acceptance_rate,
        report.avg_qty_delta,
      ],
    ];
    return {
      filename: csvFilename('recommendation-decisions', report.business_date),
      csv: toCsv(headers, rows),
    };
  }
}
