import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { parseCoverDaysArg, parseSpreadArg, seedDemoStock } from './seed-demo-stock.js';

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

export function validateResetDbName(databaseUrl: string): string {
  let dbName = '';
  try {
    const parsed = new URL(databaseUrl);
    dbName = parsed.pathname.replace(/^\//, '');
  } catch {
    throw new Error(`Invalid DATABASE_URL: cannot parse database name`);
  }
  if (dbName !== 'fresh_inventory' && !dbName.endsWith('_test')) {
    throw new Error(
      `Refusing demo:reset on database "${dbName}". Allowed only for "fresh_inventory" or "*_test".`,
    );
  }
  return dbName;
}

export async function resetDemoDatabase(options: {
  yes: boolean;
  coverDays?: number | null;
  spread?: boolean;
  databaseUrl?: string;
  prisma?: PrismaClient;
}): Promise<{
  executed: boolean;
  database: string;
  businessDate: string;
  seededCount?: number;
  totalUnits?: number;
}> {
  loadRootEnv();
  const dbUrl = options.databaseUrl ?? process.env.DATABASE_URL ?? '';
  const dbName = validateResetDbName(dbUrl);

  if (!options.yes) {
    return {
      executed: false,
      database: dbName,
      businessDate: '2017-07-18',
    };
  }

  const ownPrisma = !options.prisma;
  const prisma = options.prisma ?? new PrismaClient();

  try {
    await prisma.$transaction(async (tx) => {
      await tx.dailyClosing.deleteMany();
      await tx.inventoryBatch.deleteMany();
      await tx.purchaseOrderItem.deleteMany();
      await tx.purchaseOrder.deleteMany();
      await tx.replenishmentRecommendation.deleteMany();
      await tx.demandForecast.deleteMany();
      await tx.forecastRun.deleteMany();
      await tx.systemSetting.upsert({
        where: { key: 'business_date' },
        update: { value: '2017-07-18' },
        create: { key: 'business_date', value: '2017-07-18' },
      });
    });

    const seeded = await seedDemoStock({
      coverDays: options.coverDays ?? null,
      spread: options.spread ?? false,
      prisma,
    });

    return {
      executed: true,
      database: dbName,
      businessDate: seeded.businessDate,
      seededCount: seeded.createdCount,
      totalUnits: seeded.totalUnits,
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
  const yes = argv.includes('--yes');
  const coverDays = parseCoverDaysArg(argv);
  const spread = parseSpreadArg(argv);

  if (!yes) {
    loadRootEnv();
    const dbName = validateResetDbName(process.env.DATABASE_URL ?? '');
    console.log(
      [
        `Dry run (missing --yes). Target database: ${dbName}`,
        'Would delete: daily_closings, inventory_batches, purchase_order_items, purchase_orders, replenishment_recommendations, demand_forecasts, forecast_runs',
        'Would reset: system_settings.business_date = 2017-07-18',
        `Would preserve: users, stores, products, product_parameters, sales_history, store_daily_context`,
        `Would re-seed demo stock with cover_days=${coverDays ?? 'default(lead_time+1)'}, spread=${spread}`,
        'Re-run with --yes to execute.',
      ].join('\n'),
    );
    process.exit(0);
  }

  resetDemoDatabase({ yes: true, coverDays, spread })
    .then((res) => {
      console.log(
        `Demo database "${res.database}" reset to ${res.businessDate}: seeded=${res.seededCount} batches, total_units=${res.totalUnits?.toFixed(3)}`,
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
