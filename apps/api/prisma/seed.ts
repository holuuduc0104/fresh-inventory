import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { load as yamlLoad } from 'js-yaml';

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

interface FamilyParams {
  lead_time_days: number;
  shelf_life_days: number;
  shortage_cost: number;
  waste_cost: number;
  order_multiple: number;
}

interface MlConfig {
  families: Record<string, FamilyParams>;
}

// DEVELOPMENT-ONLY seed password. Never use in production.
const DEV_SEED_PASSWORD = 'Admin@12345';

async function main(): Promise<void> {
  loadRootEnv();
  const prisma = new PrismaClient();

  try {
    const interimDir = path.join(REPO_ROOT, 'ml', 'data', 'interim');
    const configPath = path.join(REPO_ROOT, 'ml', 'configs', 'config.yaml');

    // 1. Seed 5 stores
    const storeRows = parseSimpleCsv(path.join(interimDir, 'stores_small.csv'));
    for (const row of storeRows) {
      await prisma.store.upsert({
        where: { code: row.store_nbr },
        update: {
          name: `Store ${row.store_nbr} (${row.city})`,
          city: row.city,
          storeType: row.type,
        },
        create: {
          code: row.store_nbr,
          name: `Store ${row.store_nbr} (${row.city})`,
          city: row.city,
          storeType: row.type,
        },
      });
    }

    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const firstStore = stores[0];
    if (!firstStore) {
      throw new Error('No stores seeded from stores_small.csv');
    }

    // 2. Seed 100 products + default product_parameters (store_id = null)
    const mlConfig = yamlLoad(fs.readFileSync(configPath, 'utf-8')) as MlConfig;
    const itemRows = parseSimpleCsv(path.join(interimDir, 'items_small.csv'));

    for (const row of itemRows) {
      const sku = row.item_nbr;
      const family = row.family;
      const product = await prisma.product.upsert({
        where: { sku },
        update: {
          name: `${family} ${sku}`,
          category: family,
          isPerishable: row.perishable === '1',
          unit: 'unit',
        },
        create: {
          sku,
          name: `${family} ${sku}`,
          category: family,
          isPerishable: row.perishable === '1',
          unit: 'unit',
        },
      });

      const famParams = mlConfig.families[family];
      if (!famParams) {
        throw new Error(`Missing family parameters in config.yaml for: ${family}`);
      }

      const existingParam = await prisma.productParameter.findFirst({
        where: { productId: product.id, storeId: null },
      });
      if (existingParam) {
        await prisma.productParameter.update({
          where: { id: existingParam.id },
          data: {
            leadTimeDays: famParams.lead_time_days,
            shelfLifeDays: famParams.shelf_life_days,
            shortageCost: famParams.shortage_cost,
            wasteCost: famParams.waste_cost,
            orderMultiple: famParams.order_multiple,
          },
        });
      } else {
        await prisma.productParameter.create({
          data: {
            productId: product.id,
            storeId: null,
            leadTimeDays: famParams.lead_time_days,
            shelfLifeDays: famParams.shelf_life_days,
            shortageCost: famParams.shortage_cost,
            wasteCost: famParams.waste_cost,
            orderMultiple: famParams.order_multiple,
          },
        });
      }
    }

    // 3. Seed 4 users (DEVELOPMENT-ONLY password "Admin@12345")
    const passwordHash = await bcrypt.hash(DEV_SEED_PASSWORD, 10);
    const seedUsers: Array<{
      name: string;
      email: string;
      role: UserRole;
      storeId: number | null;
    }> = [
      {
        name: 'System Administrator',
        email: 'admin@freshinventory.local',
        role: UserRole.admin,
        storeId: null,
      },
      {
        name: 'Inventory Manager',
        email: 'manager@freshinventory.local',
        role: UserRole.inventory_manager,
        storeId: firstStore.id,
      },
      {
        name: 'Purchasing Staff',
        email: 'purchasing@freshinventory.local',
        role: UserRole.purchasing_staff,
        storeId: firstStore.id,
      },
      {
        name: 'Purchasing Assistant',
        email: 'purchasing2@freshinventory.local',
        role: UserRole.purchasing_staff,
        storeId: firstStore.id,
      },
    ];

    for (const u of seedUsers) {
      await prisma.user.upsert({
        where: { email: u.email },
        update: {
          name: u.name,
          password: passwordHash,
          role: u.role,
          storeId: u.storeId,
          isActive: true,
        },
        create: {
          name: u.name,
          email: u.email,
          password: passwordHash,
          role: u.role,
          storeId: u.storeId,
          isActive: true,
        },
      });
    }

    // 4. Seed system_settings (default business_date = 2017-07-18)
    await prisma.systemSetting.upsert({
      where: { key: 'business_date' },
      update: { value: '2017-07-18' },
      create: { key: 'business_date', value: '2017-07-18' },
    });

    const [storeCount, productCount, paramCount, userCount] = await Promise.all([
      prisma.store.count(),
      prisma.product.count(),
      prisma.productParameter.count(),
      prisma.user.count(),
    ]);
    console.log(
      `Seeded: stores=${storeCount}, products=${productCount}, product_parameters=${paramCount}, users=${userCount}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
