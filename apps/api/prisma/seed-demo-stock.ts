import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Prisma, PrismaClient } from '@prisma/client';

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

export function parseCoverDaysArg(argv: string[]): number | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cover-days') {
      const next = argv[i + 1];
      if (!next) {
        throw new Error('--cover-days requires a positive numeric value');
      }
      const parsed = Number(next);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --cover-days value "${next}": must be a number > 0`);
      }
      return parsed;
    }
    if (arg.startsWith('--cover-days=')) {
      const raw = arg.slice('--cover-days='.length);
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --cover-days value "${raw}": must be a number > 0`);
      }
      return parsed;
    }
  }
  return null;
}

export function parseSpreadArg(argv: string[]): boolean {
  return argv.includes('--spread');
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seed idempotent demo inventory batches at business_date using the initial stock rule:
 *   - avg7 = mean of open-day unit_sales in [business_date - 6d .. business_date]
 *   - init_stock = avg7 * (coverDays ?? (lead_time_days + 1)) * (spread ? random[0.4, 2.0) : 1)
 *   - expiry_date = business_date + shelf_life_days
 * Demo batches are tagged via batch_code prefix "DEMO-" so re-running replaces only demo batches.
 */
export async function seedDemoStock(options: {
  coverDays?: number | null;
  spread?: boolean;
  prisma?: PrismaClient;
} = {}): Promise<{
  businessDate: string;
  coverDays: number | null;
  spread: boolean;
  deletedCount: number;
  createdCount: number;
  totalUnits: number;
}> {
  loadRootEnv();
  const coverDays = options.coverDays ?? null;
  const spread = options.spread ?? false;
  if (coverDays !== null && (!Number.isFinite(coverDays) || coverDays <= 0)) {
    throw new Error(`Invalid coverDays "${coverDays}": must be a number > 0`);
  }

  const ownPrisma = !options.prisma;
  const prisma = options.prisma ?? new PrismaClient();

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

    const recentSales = await prisma.salesHistory.findMany({
      where: {
        saleDate: { gte: windowStart, lte: businessDate },
      },
      select: { storeId: true, productId: true, saleDate: true, unitSales: true },
    });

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
      quantityReceived: Prisma.Decimal;
      quantityOnHand: Prisma.Decimal;
      receivedAt: Date;
      expiryDate: Date;
      receivedBy: number | null;
    }> = [];

    const rng = spread ? createMulberry32(42) : null;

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
        const baseMultiplier = coverDays !== null ? coverDays : eff.leadTimeDays + 1;
        const spreadFactor = rng ? 0.4 + rng() * 1.6 : 1;
        const daysMultiplier = baseMultiplier * spreadFactor;
        const initStockDec = new Prisma.Decimal(avg7)
          .mul(daysMultiplier)
          .toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
        if (initStockDec.lte(0)) continue;

        const storeMeta = storeById.get(s.id)!;
        const prodMeta = productById.get(p.id)!;
        batchesToCreate.push({
          storeId: s.id,
          productId: p.id,
          batchCode: `DEMO-${storeMeta.code}-${prodMeta.sku}-${stamp}`,
          quantityReceived: initStockDec,
          quantityOnHand: initStockDec,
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

    const totalUnitsDec = batchesToCreate.reduce(
      (acc, b) => acc.add(b.quantityOnHand),
      new Prisma.Decimal(0),
    );
    const totalUnits = Number(
      totalUnitsDec.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP).toFixed(3),
    );
    return {
      businessDate: businessDateStr,
      coverDays,
      spread,
      deletedCount: result.deletedCount,
      createdCount: result.createdCount,
      totalUnits,
    };
  } finally {
    if (ownPrisma) {
      await prisma.$disconnect();
    }
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const argv = process.argv.slice(2);
  const coverDays = parseCoverDaysArg(argv);
  const spread = parseSpreadArg(argv);
  seedDemoStock({ coverDays, spread })
    .then((res) => {
      console.log(
        `Demo stock seeded at business_date=${res.businessDate}, cover_days=${res.coverDays ?? 'default(lead_time+1)'}, spread=${res.spread}: deleted=${res.deletedCount}, created=${res.createdCount}, total_units=${res.totalUnits.toFixed(3)}`,
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
