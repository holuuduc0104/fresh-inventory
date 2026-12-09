import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ZERO, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { QueryDailyClosingsDto } from './dto/query-daily-closings.dto.js';

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildWhere(query: QueryDailyClosingsDto): Prisma.DailyClosingWhereInput {
  if (query.date_from && query.date_to && query.date_from > query.date_to) {
    throw new BadRequestException('date_from must be on or before date_to');
  }

  const businessDateFilter: Prisma.DateTimeFilter = {};
  if (query.date_from) {
    businessDateFilter.gte = new Date(`${query.date_from.slice(0, 10)}T00:00:00.000Z`);
  }
  if (query.date_to) {
    businessDateFilter.lte = new Date(`${query.date_to.slice(0, 10)}T00:00:00.000Z`);
  }

  return {
    ...(query.date_from || query.date_to ? { businessDate: businessDateFilter } : {}),
    ...(query.store_id !== undefined ? { storeId: query.store_id } : {}),
    ...(query.family ? { product: { category: query.family } } : {}),
  };
}

function computeRates(
  sales: Prisma.Decimal,
  fulfilled: Prisma.Decimal,
  expired: Prisma.Decimal,
  availableBase: Prisma.Decimal,
) {
  const fill_rate = sales.gt(ZERO)
    ? Number(fulfilled.div(sales).toDecimalPlaces(4).toFixed(4))
    : 1;
  const waste_rate = availableBase.gt(ZERO)
    ? Number(expired.div(availableBase).toDecimalPlaces(4).toFixed(4))
    : 0;
  return { fill_rate, waste_rate };
}

@Injectable()
export class DailyClosingsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findAll(query: QueryDailyClosingsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const where = buildWhere(query);

    const [items, total] = await Promise.all([
      this.prisma.dailyClosing.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ businessDate: 'desc' }, { storeId: 'asc' }, { productId: 'asc' }],
        include: {
          store: { select: { id: true, code: true, name: true, city: true } },
          product: { select: { id: true, sku: true, name: true, category: true } },
        },
      }),
      this.prisma.dailyClosing.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getSummary(query: QueryDailyClosingsDto) {
    const where = buildWhere(query);
    const rows = await this.prisma.dailyClosing.findMany({
      where,
      orderBy: [{ businessDate: 'asc' }, { storeId: 'asc' }, { productId: 'asc' }],
      include: {
        product: { select: { category: true } },
      },
    });

    let salesTotal = ZERO;
    let fulfilledTotal = ZERO;
    let lostTotal = ZERO;
    let expiredTotal = ZERO;
    let receivedTotal = ZERO;
    let windowInitialOpeningTotal = ZERO;
    const seenPairsInWindow = new Set<string>();
    const seenPairsByFamily = new Map<string, Set<string>>();

    const byDateMap = new Map<
      string,
      {
        business_date: string;
        sales: Prisma.Decimal;
        fulfilled: Prisma.Decimal;
        lost: Prisma.Decimal;
        expired: Prisma.Decimal;
        received: Prisma.Decimal;
        availableBase: Prisma.Decimal;
      }
    >();

    const byFamilyMap = new Map<
      string,
      {
        family: string;
        sales: Prisma.Decimal;
        fulfilled: Prisma.Decimal;
        lost: Prisma.Decimal;
        expired: Prisma.Decimal;
        received: Prisma.Decimal;
        initialOpening: Prisma.Decimal;
      }
    >();

    for (const row of rows) {
      const dateStr = toIsoDate(row.businessDate);
      const family = row.product.category;
      const pairKey = `${row.storeId}|${row.productId}`;

      const sales = toDecimal(row.salesUnits);
      const fulfilled = toDecimal(row.fulfilledUnits);
      const lost = toDecimal(row.lostUnits);
      const expired = toDecimal(row.expiredUnits);
      const received = toDecimal(row.receivedUnits);
      const closing = toDecimal(row.closingStock);
      // Opening stock at start of this day (before day's receipts) = closing + fulfilled + expired - received
      const opening = Prisma.Decimal.max(
        ZERO,
        closing.add(fulfilled).add(expired).sub(received),
      );
      const dayAvailableBase = opening.add(received);

      salesTotal = salesTotal.add(sales);
      fulfilledTotal = fulfilledTotal.add(fulfilled);
      lostTotal = lostTotal.add(lost);
      expiredTotal = expiredTotal.add(expired);
      receivedTotal = receivedTotal.add(received);

      if (!seenPairsInWindow.has(pairKey)) {
        seenPairsInWindow.add(pairKey);
        windowInitialOpeningTotal = windowInitialOpeningTotal.add(opening);
      }

      let dEntry = byDateMap.get(dateStr);
      if (!dEntry) {
        dEntry = {
          business_date: dateStr,
          sales: ZERO,
          fulfilled: ZERO,
          lost: ZERO,
          expired: ZERO,
          received: ZERO,
          availableBase: ZERO,
        };
        byDateMap.set(dateStr, dEntry);
      }
      dEntry.sales = dEntry.sales.add(sales);
      dEntry.fulfilled = dEntry.fulfilled.add(fulfilled);
      dEntry.lost = dEntry.lost.add(lost);
      dEntry.expired = dEntry.expired.add(expired);
      dEntry.received = dEntry.received.add(received);
      dEntry.availableBase = dEntry.availableBase.add(dayAvailableBase);

      let fEntry = byFamilyMap.get(family);
      if (!fEntry) {
        fEntry = {
          family,
          sales: ZERO,
          fulfilled: ZERO,
          lost: ZERO,
          expired: ZERO,
          received: ZERO,
          initialOpening: ZERO,
        };
        byFamilyMap.set(family, fEntry);
      }
      fEntry.sales = fEntry.sales.add(sales);
      fEntry.fulfilled = fEntry.fulfilled.add(fulfilled);
      fEntry.lost = fEntry.lost.add(lost);
      fEntry.expired = fEntry.expired.add(expired);
      fEntry.received = fEntry.received.add(received);

      let famSeen = seenPairsByFamily.get(family);
      if (!famSeen) {
        famSeen = new Set<string>();
        seenPairsByFamily.set(family, famSeen);
      }
      if (!famSeen.has(pairKey)) {
        famSeen.add(pairKey);
        fEntry.initialOpening = fEntry.initialOpening.add(opening);
      }
    }

    const totalAvailableBase = windowInitialOpeningTotal.add(receivedTotal);
    const totalRates = computeRates(salesTotal, fulfilledTotal, expiredTotal, totalAvailableBase);

    return {
      totals: {
        sales_units: toNum3(salesTotal),
        fulfilled_units: toNum3(fulfilledTotal),
        lost_units: toNum3(lostTotal),
        expired_units: toNum3(expiredTotal),
        received_units: toNum3(receivedTotal),
        ...totalRates,
      },
      by_date: Array.from(byDateMap.values()).map((d) => ({
        business_date: d.business_date,
        sales_units: toNum3(d.sales),
        fulfilled_units: toNum3(d.fulfilled),
        lost_units: toNum3(d.lost),
        expired_units: toNum3(d.expired),
        received_units: toNum3(d.received),
        ...computeRates(d.sales, d.fulfilled, d.expired, d.availableBase),
      })),
      by_family: Array.from(byFamilyMap.values())
        .sort((a, b) => a.family.localeCompare(b.family))
        .map((f) => ({
          family: f.family,
          sales_units: toNum3(f.sales),
          fulfilled_units: toNum3(f.fulfilled),
          lost_units: toNum3(f.lost),
          expired_units: toNum3(f.expired),
          received_units: toNum3(f.received),
          ...computeRates(
            f.sales,
            f.fulfilled,
            f.expired,
            f.initialOpening.add(f.received),
          ),
        })),
    };
  }
}
