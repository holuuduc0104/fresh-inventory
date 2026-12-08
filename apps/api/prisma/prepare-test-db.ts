import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { load as yamlLoad } from 'js-yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '../..');

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing env file: ${filePath}`);
  }
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const k = trimmed.slice(0, idx).trim();
    const v = trimmed.slice(idx + 1).trim().replace(/^"|"$/g, '');
    out[k] = v;
  }
  return out;
}

function parseSimpleCsv(filePath: string): Record<string, string>[] {
  const content = fs.readFileSync(filePath, 'utf-8').trim();
  const [headerLine, ...rows] = content.split(/\r?\n/);
  const headers = headerLine.split(',').map((h) => h.trim());
  return rows
    .filter((r) => r.trim().length > 0)
    .map((line) => {
      const cols = line.split(',');
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = (cols[idx] ?? '').trim();
      });
      return obj;
    });
}

function extractDbName(databaseUrl: string): string {
  const parsed = new URL(databaseUrl);
  return parsed.pathname.replace(/^\//, '');
}

interface MlConfig {
  families: Record<
    string,
    {
      lead_time_days: number;
      shelf_life_days: number;
      shortage_cost: number;
      waste_cost: number;
      order_multiple: number;
    }
  >;
}

// DEVELOPMENT-ONLY seed password for isolated test database.
const TEST_SEED_PASSWORD = 'Admin@12345';

async function main(): Promise<void> {
  const rootEnv = parseEnvFile(path.join(REPO_ROOT, '.env'));
  const testEnv = parseEnvFile(path.join(API_ROOT, '.env.test'));

  const testDbUrl = testEnv.DATABASE_URL;
  if (!testDbUrl) {
    throw new Error('DATABASE_URL is missing in apps/api/.env.test');
  }
  const dbName = extractDbName(testDbUrl);
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to prepare non-test database "${dbName}". Database name must end with "_test".`,
    );
  }

  const rootPassword = rootEnv.MYSQL_ROOT_PASSWORD;
  const mysqlUser = rootEnv.MYSQL_USER;
  if (!rootPassword || !mysqlUser) {
    throw new Error('MYSQL_ROOT_PASSWORD and MYSQL_USER are required in root .env');
  }

  // 1. Create test DB and grant privileges via docker compose db container
  const sql = `CREATE DATABASE IF NOT EXISTS \`${dbName}\`; GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${mysqlUser}'@'%'; FLUSH PRIVILEGES;`;
  execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'db', 'mysql', '-uroot', `-p${rootPassword}`, '-e', sql],
    { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  // 2. Run prisma migrate deploy against test DB
  const prismaCli = path.join(API_ROOT, 'node_modules', 'prisma', 'build', 'index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: testDbUrl },
    stdio: 'inherit',
  });

  // 3. Seed minimal deterministic test dataset (no large sales_history)
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  try {
    await prisma.$transaction([
      prisma.inventoryBatch.deleteMany(),
      prisma.purchaseOrderItem.deleteMany(),
      prisma.purchaseOrder.deleteMany(),
      prisma.replenishmentRecommendation.deleteMany(),
      prisma.demandForecast.deleteMany(),
      prisma.forecastRun.deleteMany(),
      prisma.salesHistory.deleteMany(),
      prisma.storeDailyContext.deleteMany(),
      prisma.productParameter.deleteMany(),
      prisma.systemSetting.deleteMany(),
      prisma.user.deleteMany(),
      prisma.product.deleteMany(),
      prisma.store.deleteMany(),
    ]);

    const interimDir = path.join(REPO_ROOT, 'ml', 'data', 'interim');
    const configPath = path.join(REPO_ROOT, 'ml', 'configs', 'config.yaml');

    // 5 stores
    const storeRows = parseSimpleCsv(path.join(interimDir, 'stores_small.csv'));
    for (const row of storeRows) {
      await prisma.store.create({
        data: {
          code: row.store_nbr,
          name: `Store ${row.store_nbr} (${row.city})`,
          city: row.city,
          storeType: row.type,
          isActive: true,
        },
      });
    }
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const firstStore = stores[0];

    // First 10 products + default product_parameters
    const mlConfig = yamlLoad(fs.readFileSync(configPath, 'utf-8')) as MlConfig;
    const itemRows = parseSimpleCsv(path.join(interimDir, 'items_small.csv')).slice(0, 10);
    for (const row of itemRows) {
      const product = await prisma.product.create({
        data: {
          sku: row.item_nbr,
          name: `${row.family} ${row.item_nbr}`,
          category: row.family,
          isPerishable: row.perishable === '1',
          unit: 'unit',
          isActive: true,
        },
      });
      const fp = mlConfig.families[row.family];
      await prisma.productParameter.create({
        data: {
          productId: product.id,
          storeId: null,
          leadTimeDays: fp.lead_time_days,
          shelfLifeDays: fp.shelf_life_days,
          shortageCost: fp.shortage_cost,
          wasteCost: fp.waste_cost,
          orderMultiple: fp.order_multiple,
        },
      });
    }

    // 4 users
    const passwordHash = await bcrypt.hash(TEST_SEED_PASSWORD, 10);
    await prisma.user.createMany({
      data: [
        {
          name: 'System Administrator',
          email: 'admin@freshinventory.local',
          password: passwordHash,
          role: UserRole.admin,
          storeId: null,
          isActive: true,
        },
        {
          name: 'Inventory Manager',
          email: 'manager@freshinventory.local',
          password: passwordHash,
          role: UserRole.inventory_manager,
          storeId: firstStore.id,
          isActive: true,
        },
        {
          name: 'Purchasing Staff',
          email: 'purchasing@freshinventory.local',
          password: passwordHash,
          role: UserRole.purchasing_staff,
          storeId: firstStore.id,
          isActive: true,
        },
        {
          name: 'Purchasing Assistant',
          email: 'purchasing2@freshinventory.local',
          password: passwordHash,
          role: UserRole.purchasing_staff,
          storeId: firstStore.id,
          isActive: true,
        },
      ],
    });

    // Minimal deterministic sales_history for business_date range & sales-history tests
    const firstProduct = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const sampleDates = [
      '2016-08-16',
      '2017-07-12',
      '2017-07-13',
      '2017-07-14',
      '2017-07-15',
      '2017-07-16',
      '2017-07-17',
      '2017-07-18',
      '2017-08-15',
    ];
    await prisma.salesHistory.createMany({
      data: sampleDates.map((d, idx) => ({
        saleDate: new Date(`${d}T00:00:00.000Z`),
        storeId: firstStore.id,
        productId: firstProduct.id,
        unitSales: 10 + idx,
        onPromotion: idx % 2 === 0,
      })),
    });

    await prisma.systemSetting.create({
      data: { key: 'business_date', value: '2017-07-18' },
    });

    const [sCnt, pCnt, ppCnt, uCnt] = await Promise.all([
      prisma.store.count(),
      prisma.product.count(),
      prisma.productParameter.count(),
      prisma.user.count(),
    ]);
    console.log(
      `Test DB "${dbName}" prepared: stores=${sCnt}, products=${pCnt}, product_parameters=${ppCnt}, users=${uCnt}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
