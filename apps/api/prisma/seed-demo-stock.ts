import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

function loadRootEnv(): void {
  const envPath = path.join(REPO_ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function addDaysUtc(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/**
 * Seed idempotent demo inventory batches at business_date using the EXACT
 * initial stock rule from ml/scripts/run_simulation.py & ml/src/simulation/policies.py:
 *   - avg7 = mean of open-day unit_sales in [business_date - 6d .. business_date]
 *   - init_stock = avg7 * (lead_time_days + 1)
 *   - expiry_date = business_date + shelf_life_days (fresh batch sellable through
 *     business_date + shelf_life_days - 1, matching simulator.py)
 * Demo batches are tagged via batch_code prefix "DEMO-" so re-running replaces only demo batches.
 */
async function main(): Promise<void> {
  loadRootEnv();
  const prisma = new PrismaClient();

  try {
    const setting = await prisma.systemSetting.findUnique({
      where: { key: 'business_date' },
    });
    const businessDateStr = setting?.value ?? '2017-07-18';
    const businessDate = new Date(`${businessDateStr}T00:00:00.000Z`);
    const windowStart = addDaysUtc(businessDate, -6);
    const stamp = businessDateStr.replace(/-/g, '');

    const [stores, products, params, adminUser] = await Promise.all([
      prisma.store.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } }),
      prisma.product.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } }),
      prisma.productParameter.findMany(),
      prisma.user.findUnique({ where: { email: 'admin@freshinventory.local' } }),
    ]);

    const paramMap = new Map<string, { leadTimeDays: number; shelfLifeDays: number }>();
    for (const p of params) {
      const key = `${p.productId}|${p.storeId ?? 'default'}`;
      paramMap.set(key, { leadTimeDays: p.leadTimeDays, shelfLifeDays: p.shelfLifeDays });
    }

    // Active series with positive sales on or before businessDate
    const positiveSeriesRows = await prisma.salesHistory.findMany({
      where: {
        saleDate: { lte: businessDate },
        unitSales: { gt: 0 },
      },
      distinct: ['storeId', 'productId'],
      select: { storeId: true, productId: true },
    });
    const activeSeriesSet = new Set(
      positiveSeriesRows.map((r) => `${r.storeId}|${r.productId}`),
    );

    // 7-day sales window [businessDate - 6d .. businessDate]
    const recentSales = await prisma.salesHistory.findMany({
      where: {
        saleDate: { gte: windowStart, lte: businessDate },
      },
      select: { storeId: true, productId: true, saleDate: true, unitSales: true },
    });

    // Open days per store in the 7-day window (a store is open on a date if it has >= 1 row)
    const openDaysByStore = new Map<number, Set<string>>();
    const salesSumBySeries = new Map<string, number>();

    for (const row of recentSales) {
      const dayIso = row.saleDate.toISOString().slice(0, 10);
      let storeDays = openDaysByStore.get(row.storeId);
      if (!storeDays) {
        storeDays = new Set<string>();
        openDaysByStore.set(row.storeId, storeDays);
      }
      storeDays.add(dayIso);

      const sKey = `${row.storeId}|${row.productId}`;
      const val = Math.max(Number(row.unitSales), 0);
      salesSumBySeries.set(sKey, (salesSumBySeries.get(sKey) ?? 0) + val);
    }

    const storeById = new Map(stores.map((s) => [s.id, s]));
    const productById = new Map(products.map((p) => [p.id, p]));

    const batchesToCreate: Array<{
      storeId: number;
      productId: number;
      batchCode: string;
      quantityReceived: number;
      quantityOnHand: number;
      receivedAt: Date;
      expiryDate: Date;
      receivedBy: number | null;
    }> = [];

    for (const s of stores) {
      const openDaysCount = openDaysByStore.get(s.id)?.size ?? 0;
      for (const p of products) {
        const sKey = `${s.id}|${p.id}`;
        if (!activeSeriesSet.has(sKey)) continue;

        const eff =
          paramMap.get(`${p.id}|${s.id}`) ?? paramMap.get(`${p.id}|default`);
        if (!eff) continue;

        const sum7 = salesSumBySeries.get(sKey) ?? 0;
        const avg7 = openDaysCount > 0 ? sum7 / openDaysCount : 0;
        const initStock = Number((avg7 * (eff.leadTimeDays + 1)).toFixed(3));
        if (initStock <= 0) continue;

        const storeMeta = storeById.get(s.id)!;
        const prodMeta = productById.get(p.id)!;
        batchesToCreate.push({
          storeId: s.id,
          productId: p.id,
          batchCode: `DEMO-${storeMeta.code}-${prodMeta.sku}-${stamp}`,
          quantityReceived: initStock,
          quantityOnHand: initStock,
          receivedAt: businessDate,
          expiryDate: addDaysUtc(businessDate, eff.shelfLifeDays),
          receivedBy: adminUser?.id ?? null,
        });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const deleted = await tx.inventoryBatch.deleteMany({
        where: { batchCode: { startsWith: 'DEMO-' } },
      });
      const created = await tx.inventoryBatch.createMany({
        data: batchesToCreate,
      });
      return { deletedCount: deleted.count, createdCount: created.count };
    });

    const totalUnits = batchesToCreate.reduce((acc, b) => acc + b.quantityOnHand, 0);
    console.log(
      `Demo stock seeded at business_date=${businessDateStr}: deleted=${result.deletedCount}, created=${result.createdCount}, total_units=${totalUnits.toFixed(3)}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
