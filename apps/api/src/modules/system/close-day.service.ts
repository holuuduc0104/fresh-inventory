import crypto from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  ForecastRunStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import { addDaysUtc, toIsoDate } from '../../common/utils/delivery-date.js';
import { ZERO, round3, toDecimal, toNum3 } from '../../common/utils/decimal.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ProductParametersService } from '../product-parameters/product-parameters.service.js';
import { BUSINESS_DATE_KEY, DEFAULT_BUSINESS_DATE } from './business-date.service.js';

function isLockContentionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('3572') ||
    msg.includes('nowait') ||
    msg.includes('lock wait timeout') ||
    msg.includes('1205') ||
    msg.includes('deadlock')
  );
}

interface SimBatch {
  id: number;
  expiryDate: Date;
  qty: Prisma.Decimal;
  initialQty: Prisma.Decimal;
}

@Injectable()
export class CloseDayService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProductParametersService)
    private readonly productParametersService: ProductParametersService,
  ) {}

  async closeDay(options: { autoReceiveDue: boolean; userId: number }) {
    // Check existence with a non-locking SELECT so we never block on an active row lock
    const existingSetting = await this.prisma.systemSetting.findUnique({
      where: { key: BUSINESS_DATE_KEY },
      select: { key: true },
    });
    if (!existingSetting) {
      await this.prisma.$executeRaw`
        INSERT IGNORE INTO system_settings (\`key\`, value, updated_at)
        VALUES (${BUSINESS_DATE_KEY}, ${DEFAULT_BUSINESS_DATE}, NOW())
      `;
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // 1. Acquire exclusive non-blocking row lock on business_date
          const lockedRows = await tx.$queryRaw<Array<{ value: string }>>`
            SELECT value
            FROM system_settings
            WHERE \`key\` = ${BUSINESS_DATE_KEY}
            FOR UPDATE NOWAIT
          `;

          const currentStr = (lockedRows[0]?.value ?? DEFAULT_BUSINESS_DATE).slice(0, 10);
          const currentT = new Date(`${currentStr}T00:00:00.000Z`);
          const nextD = addDaysUtc(currentT, 1);
          const nextDStr = toIsoDate(nextD);

          // 2. Ensure no forecast run is currently running
          const runningForecast = await tx.forecastRun.findFirst({
            where: { status: ForecastRunStatus.running },
            select: { id: true },
          });
          if (runningForecast) {
            throw new ConflictException(
              `Cannot close day while forecast run (id=${runningForecast.id}) is running`,
            );
          }

          // 3. Verify sales_history exists for day D = T + 1
          const salesRows = await tx.salesHistory.findMany({
            where: { saleDate: nextD },
            select: { storeId: true, productId: true, unitSales: true },
          });
          if (salesRows.length === 0) {
            throw new ConflictException('No more sales data: the demo period has ended');
          }

          // 4. Load active stores, active products, and all non-empty batches
          const [stores, products, openBatches] = await Promise.all([
            tx.store.findMany({
              where: { isActive: true },
              select: { id: true },
            }),
            tx.product.findMany({
              where: { isActive: true },
              select: { id: true, category: true },
            }),
            tx.inventoryBatch.findMany({
              where: { quantityOnHand: { gt: 0 } },
              orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                storeId: true,
                productId: true,
                expiryDate: true,
                quantityOnHand: true,
              },
            }),
          ]);

          const activeStoreIds = new Set(stores.map((s) => s.id));
          const productCategoryById = new Map(products.map((p) => [p.id, p.category]));

          const salesByPair = new Map<string, Prisma.Decimal>();
          for (const row of salesRows) {
            if (!activeStoreIds.has(row.storeId) || !productCategoryById.has(row.productId)) {
              continue;
            }
            const key = `${row.storeId}|${row.productId}`;
            const val = Prisma.Decimal.max(ZERO, toDecimal(row.unitSales));
            salesByPair.set(key, round3((salesByPair.get(key) ?? ZERO).add(val)));
          }

          const batchesByPair = new Map<string, SimBatch[]>();
          const openingByPair = new Map<string, Prisma.Decimal>();
          for (const b of openBatches) {
            if (!activeStoreIds.has(b.storeId) || !productCategoryById.has(b.productId)) {
              continue;
            }
            const key = `${b.storeId}|${b.productId}`;
            const qty = round3(toDecimal(b.quantityOnHand));
            let list = batchesByPair.get(key);
            if (!list) {
              list = [];
              batchesByPair.set(key, list);
            }
            list.push({
              id: b.id,
              expiryDate: b.expiryDate,
              qty,
              initialQty: qty,
            });
            openingByPair.set(key, round3((openingByPair.get(key) ?? ZERO).add(qty)));
          }

          // 5. Step (a): Auto-receive due POs at start of day D
          const receivedByPair = new Map<string, Prisma.Decimal>();
          let autoReceivedPosCount = 0;

          if (options.autoReceiveDue) {
            const duePos = await tx.purchaseOrder.findMany({
              where: {
                status: {
                  in: [PurchaseOrderStatus.ordered, PurchaseOrderStatus.partially_received],
                },
                expectedDeliveryDate: { lte: nextD },
              },
              orderBy: { id: 'asc' },
              include: {
                items: {
                  orderBy: { id: 'asc' },
                },
              },
            });

            const stamp = nextDStr.replace(/-/g, '');
            const batchesToCreate: Prisma.InventoryBatchCreateManyInput[] = [];

            for (const po of duePos) {
              if (!activeStoreIds.has(po.storeId)) continue;
              let poTouched = false;

              for (const item of po.items) {
                if (!productCategoryById.has(item.productId)) continue;
                const remaining = round3(
                  toDecimal(item.quantity).sub(toDecimal(item.receivedQuantity)),
                );
                if (remaining.lte(ZERO)) continue;

                const eff = await this.productParametersService.getEffectiveParameters(
                  item.productId,
                  po.storeId,
                );
                // Option 2: auto-received at start of D is sellable on D .. D + shelf_life - 1
                const shelfDays = Math.max(eff.shelfLifeDays, 1);
                const expiryDate = addDaysUtc(nextD, shelfDays - 1);
                const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
                const batchCode = `B-${po.storeId}-${item.productId}-${stamp}-${rand}`;

                batchesToCreate.push({
                  storeId: po.storeId,
                  productId: item.productId,
                  batchCode,
                  quantityReceived: remaining,
                  quantityOnHand: remaining,
                  receivedAt: nextD,
                  expiryDate,
                  purchaseOrderItemId: item.id,
                  receivedBy: options.userId,
                });

                await tx.purchaseOrderItem.update({
                  where: { id: item.id },
                  data: { receivedQuantity: item.quantity },
                });

                const key = `${po.storeId}|${item.productId}`;
                receivedByPair.set(
                  key,
                  round3((receivedByPair.get(key) ?? ZERO).add(remaining)),
                );

                let list = batchesByPair.get(key);
                if (!list) {
                  list = [];
                  batchesByPair.set(key, list);
                }
                // id: 0 indicates newly created batch (already persisted via createMany)
                list.push({
                  id: 0,
                  expiryDate,
                  qty: remaining,
                  initialQty: remaining,
                });

                poTouched = true;
              }

              await tx.purchaseOrder.update({
                where: { id: po.id },
                data: { status: PurchaseOrderStatus.received },
              });
              if (poTouched) {
                autoReceivedPosCount += 1;
              }
            }

            if (batchesToCreate.length > 0) {
              // Persist newly created batches, then reload their IDs so subsequent FIFO updates can target them cleanly
              await tx.inventoryBatch.createMany({ data: batchesToCreate });

              const newlyCreated = await tx.inventoryBatch.findMany({
                where: {
                  receivedAt: nextD,
                  purchaseOrderItemId: { not: null },
                  batchCode: { startsWith: 'B-' },
                },
                orderBy: [{ id: 'asc' }],
                select: {
                  id: true,
                  storeId: true,
                  productId: true,
                  expiryDate: true,
                  quantityOnHand: true,
                },
              });

              // Replace placeholder id: 0 entries for pairs that received auto-batches
              for (const key of receivedByPair.keys()) {
                const existing = (batchesByPair.get(key) ?? []).filter((b) => b.id !== 0);
                batchesByPair.set(key, existing);
              }
              for (const nb of newlyCreated) {
                const key = `${nb.storeId}|${nb.productId}`;
                const list = batchesByPair.get(key) ?? [];
                const qty = round3(toDecimal(nb.quantityOnHand));
                list.push({
                  id: nb.id,
                  expiryDate: nb.expiryDate,
                  qty,
                  initialQty: qty,
                });
                batchesByPair.set(key, list);
              }
            }
          }

          // 6. Step (b) & (c): FIFO demand & end-of-day expiry per active pair with stock or sales
          const allPairKeys = new Set<string>([
            ...batchesByPair.keys(),
            ...salesByPair.keys(),
          ]);

          const closingRows: Prisma.DailyClosingCreateManyInput[] = [];
          const batchUpdates: Array<{ id: number; qty: Prisma.Decimal }> = [];

          let totalOpening = ZERO;
          let totalSales = ZERO;
          let totalFulfilled = ZERO;
          let totalLost = ZERO;
          let totalExpired = ZERO;
          let totalReceived = ZERO;
          let totalClosing = ZERO;

          const byFamilyMap = new Map<
            string,
            {
              family: string;
              sales_units: Prisma.Decimal;
              fulfilled_units: Prisma.Decimal;
              lost_units: Prisma.Decimal;
              expired_units: Prisma.Decimal;
              received_units: Prisma.Decimal;
              closing_stock: Prisma.Decimal;
            }
          >();

          const nextDMs = nextD.getTime();

          for (const key of Array.from(allPairKeys).sort()) {
            const [storeIdStr, productIdStr] = key.split('|');
            const storeId = Number(storeIdStr);
            const productId = Number(productIdStr);
            const family = productCategoryById.get(productId)!;

            const opening = openingByPair.get(key) ?? ZERO;
            const received = receivedByPair.get(key) ?? ZERO;
            const sales = salesByPair.get(key) ?? ZERO;
            const pairBatches = (batchesByPair.get(key) ?? []).sort(
              (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime() || a.id - b.id,
            );

            // Step (b): FIFO sell from batches with expiryDate >= D
            let remainingDemand = sales;
            let fulfilled = ZERO;

            for (const b of pairBatches) {
              if (b.qty.lte(ZERO) || b.expiryDate.getTime() < nextDMs) {
                continue;
              }
              if (remainingDemand.lte(ZERO)) break;
              const take = round3(Prisma.Decimal.min(b.qty, remainingDemand));
              b.qty = round3(b.qty.sub(take));
              fulfilled = round3(fulfilled.add(take));
              remainingDemand = round3(remainingDemand.sub(take));
            }

            const lost = round3(sales.sub(fulfilled));

            // Step (c): Expire remaining units on batches with expiryDate <= D
            let expired = ZERO;
            let closing = ZERO;

            for (const b of pairBatches) {
              if (b.qty.lt(ZERO)) {
                throw new InternalServerErrorException(
                  `Close day failed: negative batch quantity for batch ${b.id}`,
                );
              }
              if (b.qty.gt(ZERO) && b.expiryDate.getTime() <= nextDMs) {
                expired = round3(expired.add(b.qty));
                b.qty = ZERO;
              } else {
                closing = round3(closing.add(b.qty));
              }

              if (!b.qty.equals(b.initialQty)) {
                batchUpdates.push({ id: b.id, qty: b.qty });
              }
            }

            // Mass conservation check per pair: |opening + received - fulfilled - expired - closing| < 0.001
            const expectedClosing = opening.add(received).sub(fulfilled).sub(expired);
            const diff = expectedClosing.sub(closing).abs();
            if (diff.gte(new Prisma.Decimal('0.001'))) {
              throw new InternalServerErrorException(
                `Close day mass conservation violated for (${storeId}, ${productId}): ` +
                  `opening=${toNum3(opening)}, received=${toNum3(received)}, fulfilled=${toNum3(fulfilled)}, ` +
                  `expired=${toNum3(expired)}, closing=${toNum3(closing)}`,
              );
            }

            closingRows.push({
              businessDate: nextD,
              storeId,
              productId,
              salesUnits: sales,
              fulfilledUnits: fulfilled,
              lostUnits: lost,
              expiredUnits: expired,
              receivedUnits: received,
              closingStock: closing,
            });

            totalOpening = totalOpening.add(opening);
            totalSales = totalSales.add(sales);
            totalFulfilled = totalFulfilled.add(fulfilled);
            totalLost = totalLost.add(lost);
            totalExpired = totalExpired.add(expired);
            totalReceived = totalReceived.add(received);
            totalClosing = totalClosing.add(closing);

            let fam = byFamilyMap.get(family);
            if (!fam) {
              fam = {
                family,
                sales_units: ZERO,
                fulfilled_units: ZERO,
                lost_units: ZERO,
                expired_units: ZERO,
                received_units: ZERO,
                closing_stock: ZERO,
              };
              byFamilyMap.set(family, fam);
            }
            fam.sales_units = fam.sales_units.add(sales);
            fam.fulfilled_units = fam.fulfilled_units.add(fulfilled);
            fam.lost_units = fam.lost_units.add(lost);
            fam.expired_units = fam.expired_units.add(expired);
            fam.received_units = fam.received_units.add(received);
            fam.closing_stock = fam.closing_stock.add(closing);
          }

          // Overall mass conservation assertion
          const totalDiff = totalOpening
            .add(totalReceived)
            .sub(totalFulfilled)
            .sub(totalExpired)
            .sub(totalClosing)
            .abs();
          if (totalDiff.gte(new Prisma.Decimal('0.001'))) {
            throw new InternalServerErrorException(
              `Close day total mass conservation violated: diff=${totalDiff.toFixed(6)}`,
            );
          }

          // Persist batch updates, daily_closings, and advance business_date
          for (const upd of batchUpdates) {
            await tx.inventoryBatch.update({
              where: { id: upd.id },
              data: { quantityOnHand: upd.qty },
            });
          }

          if (closingRows.length > 0) {
            await tx.dailyClosing.createMany({ data: closingRows });
          }

          await tx.systemSetting.update({
            where: { key: BUSINESS_DATE_KEY },
            data: { value: nextDStr },
          });

          const fillRate = totalSales.gt(ZERO)
            ? Number(totalFulfilled.div(totalSales).toDecimalPlaces(4).toFixed(4))
            : 1;

          return {
            business_date: nextDStr,
            previous_business_date: currentStr,
            pairs_processed: closingRows.length,
            auto_received_pos_count: autoReceivedPosCount,
            totals: {
              sales_units: toNum3(totalSales),
              fulfilled_units: toNum3(totalFulfilled),
              lost_units: toNum3(totalLost),
              expired_units: toNum3(totalExpired),
              received_units: toNum3(totalReceived),
              closing_stock: toNum3(totalClosing),
              fill_rate: fillRate,
            },
            by_family: Array.from(byFamilyMap.values())
              .sort((a, b) => a.family.localeCompare(b.family))
              .map((f) => ({
                family: f.family,
                sales_units: toNum3(f.sales_units),
                fulfilled_units: toNum3(f.fulfilled_units),
                lost_units: toNum3(f.lost_units),
                expired_units: toNum3(f.expired_units),
                received_units: toNum3(f.received_units),
                closing_stock: toNum3(f.closing_stock),
                fill_rate: f.sales_units.gt(ZERO)
                  ? Number(f.fulfilled_units.div(f.sales_units).toDecimalPlaces(4).toFixed(4))
                  : 1,
              })),
          };
        },
        { timeout: 60000 },
      );
    } catch (err) {
      if (isLockContentionError(err)) {
        throw new ConflictException('Another close-day is already in progress.');
      }
      throw err;
    }
  }
}
