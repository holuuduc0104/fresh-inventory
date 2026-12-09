import { Inject, Injectable } from '@nestjs/common';
import {
  ForecastRunStatus,
  Prisma,
  PurchaseOrderStatus,
  RecommendationStatus,
  RiskFlag,
} from '@prisma/client';
import { ZERO, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BusinessDateService } from '../system/business-date.service.js';

function addDaysUtc(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

@Injectable()
export class DashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BusinessDateService)
    private readonly businessDateService: BusinessDateService,
  ) {}

  async getSummary() {
    const businessDate = await this.businessDateService.getBusinessDate();
    const businessDateStr = businessDate.toISOString().slice(0, 10);
    const soonLimit = addDaysUtc(businessDate, 2);

    const [latestSucceeded, runningRun, batches, latestClosingDateRow, openPoRows] =
      await Promise.all([
        this.prisma.forecastRun.findFirst({
          where: { status: ForecastRunStatus.succeeded },
          orderBy: { id: 'desc' },
        }),
        this.prisma.forecastRun.findFirst({
          where: { status: ForecastRunStatus.running },
          orderBy: { id: 'desc' },
          select: { id: true, startedAt: true },
        }),
        this.prisma.inventoryBatch.findMany({
          where: { quantityOnHand: { gt: 0 } },
          select: { quantityOnHand: true, expiryDate: true },
        }),
        this.prisma.dailyClosing.findFirst({
          orderBy: { businessDate: 'desc' },
          select: { businessDate: true },
        }),
        this.prisma.purchaseOrder.findMany({
          where: {
            status: {
              in: [PurchaseOrderStatus.ordered, PurchaseOrderStatus.partially_received],
            },
          },
          select: {
            id: true,
            items: {
              select: { quantity: true, receivedQuantity: true },
            },
          },
        }),
      ]);

    let lastClosing: {
      business_date: string;
      sales_units: number;
      fulfilled_units: number;
      lost_units: number;
      expired_units: number;
      fill_rate: number;
    } | null = null;

    if (latestClosingDateRow) {
      const dayClosings = await this.prisma.dailyClosing.findMany({
        where: { businessDate: latestClosingDateRow.businessDate },
        select: {
          salesUnits: true,
          fulfilledUnits: true,
          lostUnits: true,
          expiredUnits: true,
        },
      });
      let sTot = ZERO;
      let fTot = ZERO;
      let lTot = ZERO;
      let eTot = ZERO;
      for (const r of dayClosings) {
        sTot = sTot.add(toDecimal(r.salesUnits));
        fTot = fTot.add(toDecimal(r.fulfilledUnits));
        lTot = lTot.add(toDecimal(r.lostUnits));
        eTot = eTot.add(toDecimal(r.expiredUnits));
      }
      lastClosing = {
        business_date: latestClosingDateRow.businessDate.toISOString().slice(0, 10),
        sales_units: toNum3(sTot),
        fulfilled_units: toNum3(fTot),
        lost_units: toNum3(lTot),
        expired_units: toNum3(eTot),
        fill_rate: sTot.gt(ZERO)
          ? Number(fTot.div(sTot).toDecimalPlaces(4).toFixed(4))
          : 1,
      };
    }

    let unitsRemaining = ZERO;
    for (const po of openPoRows) {
      for (const it of po.items) {
        const rem = Prisma.Decimal.max(
          ZERO,
          toDecimal(it.quantity).sub(toDecimal(it.receivedQuantity)),
        );
        unitsRemaining = unitsRemaining.add(rem);
      }
    }

    const staleForecast =
      !latestSucceeded ||
      businessDateStr > latestSucceeded.originDate.toISOString().slice(0, 10);

    let usableTotal = 0;
    let expiringSoonTotal = 0;
    let expiredOnShelfTotal = 0;

    for (const batch of batches) {
      const qty = Number(batch.quantityOnHand);
      if (batch.expiryDate.getTime() <= businessDate.getTime()) {
        expiredOnShelfTotal += qty;
      } else {
        usableTotal += qty;
        if (batch.expiryDate.getTime() <= soonLimit.getTime()) {
          expiringSoonTotal += qty;
        }
      }
    }

    const byStatus: Record<RecommendationStatus, number> = {
      pending: 0,
      approved: 0,
      rejected: 0,
      edited: 0,
      superseded: 0,
    };

    const byRiskFlag: Record<RiskFlag, number> = {
      normal: 0,
      stockout: 0,
      overstock: 0,
      expiry: 0,
    };

    const pendingByRiskFlag: Record<RiskFlag, number> = {
      normal: 0,
      stockout: 0,
      overstock: 0,
      expiry: 0,
    };

    let unitsByFamily: Array<{
      family: string;
      suggested_units: number;
      item_count: number;
    }> = [];

    let flaggedByFamily: Array<{
      family: string;
      stockout: number;
      expiry: number;
      overstock: number;
      normal: number;
    }> = [];

    let pendingUnitsByFamily: Array<{
      family: string;
      suggested_units: number;
      item_count: number;
    }> = [];

    let pendingFlaggedByFamily: Array<{
      family: string;
      stockout: number;
      expiry: number;
      overstock: number;
      normal: number;
    }> = [];

    let seriesCount = 0;

    if (latestSucceeded) {
      const recs = await this.prisma.replenishmentRecommendation.findMany({
        where: { runId: latestSucceeded.id },
        select: {
          status: true,
          riskFlag: true,
          recommendedQty: true,
          finalQty: true,
          product: { select: { category: true } },
        },
      });

      seriesCount = recs.length;

      const unitsMap = new Map<string, { suggested_units: number; item_count: number }>();
      const flagMap = new Map<
        string,
        { stockout: number; expiry: number; overstock: number; normal: number }
      >();
      const pendingUnitsMap = new Map<
        string,
        { suggested_units: number; item_count: number }
      >();
      const pendingFlagMap = new Map<
        string,
        { stockout: number; expiry: number; overstock: number; normal: number }
      >();

      for (const rec of recs) {
        byStatus[rec.status] += 1;
        byRiskFlag[rec.riskFlag] += 1;

        const family = rec.product.category;
        const qty = Number(rec.finalQty ?? rec.recommendedQty);

        const uEntry = unitsMap.get(family) ?? { suggested_units: 0, item_count: 0 };
        uEntry.suggested_units += qty;
        uEntry.item_count += 1;
        unitsMap.set(family, uEntry);

        const fEntry = flagMap.get(family) ?? {
          stockout: 0,
          expiry: 0,
          overstock: 0,
          normal: 0,
        };
        fEntry[rec.riskFlag] += 1;
        flagMap.set(family, fEntry);

        const puEntry = pendingUnitsMap.get(family) ?? {
          suggested_units: 0,
          item_count: 0,
        };
        const pfEntry = pendingFlagMap.get(family) ?? {
          stockout: 0,
          expiry: 0,
          overstock: 0,
          normal: 0,
        };

        if (rec.status === RecommendationStatus.pending) {
          pendingByRiskFlag[rec.riskFlag] += 1;
          puEntry.suggested_units += qty;
          puEntry.item_count += 1;
          pfEntry[rec.riskFlag] += 1;
        }

        pendingUnitsMap.set(family, puEntry);
        pendingFlagMap.set(family, pfEntry);
      }

      unitsByFamily = Array.from(unitsMap.entries())
        .map(([family, stats]) => ({
          family,
          suggested_units: Number(stats.suggested_units.toFixed(3)),
          item_count: stats.item_count,
        }))
        .sort(
          (a, b) =>
            b.suggested_units - a.suggested_units || a.family.localeCompare(b.family),
        );

      flaggedByFamily = Array.from(flagMap.entries())
        .map(([family, counts]) => ({
          family,
          ...counts,
        }))
        .sort((a, b) => a.family.localeCompare(b.family));

      pendingUnitsByFamily = Array.from(pendingUnitsMap.entries())
        .map(([family, stats]) => ({
          family,
          suggested_units: Number(stats.suggested_units.toFixed(3)),
          item_count: stats.item_count,
        }))
        .sort(
          (a, b) =>
            b.suggested_units - a.suggested_units || a.family.localeCompare(b.family),
        );

      pendingFlaggedByFamily = Array.from(pendingFlagMap.entries())
        .map(([family, counts]) => ({
          family,
          ...counts,
        }))
        .sort((a, b) => a.family.localeCompare(b.family));
    }

    return {
      business_date: businessDateStr,
      latest_run: latestSucceeded
        ? {
            id: latestSucceeded.id,
            status: latestSucceeded.status,
            started_at: latestSucceeded.startedAt,
            finished_at: latestSucceeded.finishedAt,
            series_count: seriesCount,
            skipped_count: latestSucceeded.skippedCount,
          }
        : null,
      running_run: runningRun
        ? {
            id: runningRun.id,
            started_at: runningRun.startedAt,
          }
        : null,
      recommendations: {
        by_status: byStatus,
        by_risk_flag: byRiskFlag,
        units_by_family: unitsByFamily,
        flagged_by_family: flaggedByFamily,
        pending_by_risk_flag: pendingByRiskFlag,
        pending_units_by_family: pendingUnitsByFamily,
        pending_flagged_by_family: pendingFlaggedByFamily,
      },
      stock: {
        usable_total: Number(usableTotal.toFixed(3)),
        expiring_soon_total: Number(expiringSoonTotal.toFixed(3)),
        expired_on_shelf_total: Number(expiredOnShelfTotal.toFixed(3)),
      },
      last_closing: lastClosing,
      stale_forecast: staleForecast,
      open_purchase_orders: {
        count: openPoRows.length,
        units_remaining: toNum3(unitsRemaining),
      },
    };
  }
}
