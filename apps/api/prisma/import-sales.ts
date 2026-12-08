import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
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

const HOLIDAY_PRIORITY: Record<string, number> = {
  Holiday: 1,
  Transfer: 2,
  Bridge: 3,
  Additional: 4,
  Event: 5,
};

async function main(): Promise<void> {
  loadRootEnv();
  const prisma = new PrismaClient();

  try {
    const interimDir = path.join(REPO_ROOT, 'ml', 'data', 'interim');

    const stores = await prisma.store.findMany();
    const products = await prisma.product.findMany();
    const storeIdByCode = new Map<string, number>(stores.map((s) => [s.code, s.id]));
    const productIdBySku = new Map<string, number>(products.map((p) => [p.sku, p.id]));

    // Build store_nbr -> { city, state } from stores_small.csv for holiday matching
    const storeMetaRows = parseSimpleCsv(path.join(interimDir, 'stores_small.csv'));
    const storeMetaByCode = new Map(
      storeMetaRows.map((r) => [r.store_nbr, { city: r.city, state: r.state }]),
    );

    // Build (storeCode, date) -> holidayType
    const holidayRows = parseSimpleCsv(path.join(interimDir, 'holidays_events.csv'));
    const holidayMap = new Map<string, { type: string; prio: number }>();

    for (const h of holidayRows) {
      if (h.transferred.toLowerCase() === 'true' || h.type === 'Work Day') continue;
      const prio = HOLIDAY_PRIORITY[h.type] ?? 99;

      for (const [code, meta] of storeMetaByCode.entries()) {
        const matches =
          h.locale === 'National' ||
          (h.locale === 'Regional' && h.locale_name === meta.state) ||
          (h.locale === 'Local' && h.locale_name === meta.city);
        if (!matches) continue;

        const key = `${code}|${h.date}`;
        const existing = holidayMap.get(key);
        if (!existing || prio < existing.prio) {
          holidayMap.set(key, { type: h.type, prio });
        }
      }
    }

    // 1. Import store_daily_context from transactions_small.csv
    const txRows = parseSimpleCsv(path.join(interimDir, 'transactions_small.csv'));
    const contextBatch = txRows
      .map((r) => {
        const storeId = storeIdByCode.get(r.store_nbr);
        if (!storeId) return null;
        const hol = holidayMap.get(`${r.store_nbr}|${r.date}`);
        return {
          storeId,
          contextDate: new Date(`${r.date}T00:00:00.000Z`),
          transactions: Number.parseInt(r.transactions, 10) || 0,
          holidayType: hol ? hol.type : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    await prisma.storeDailyContext.createMany({
      data: contextBatch,
      skipDuplicates: true,
    });

    // 2. Stream train_small.csv in chunks of 5,000 into sales_history
    const trainPath = path.join(interimDir, 'train_small.csv');
    const rl = readline.createInterface({
      input: fs.createReadStream(trainPath, { encoding: 'utf-8' }),
      crlfDelay: Infinity,
    });

    const CHUNK_SIZE = 5000;
    let isHeader = true;
    let chunk: Array<{
      saleDate: Date;
      storeId: number;
      productId: number;
      unitSales: number;
      onPromotion: boolean;
    }> = [];
    let processed = 0;

    for await (const line of rl) {
      if (isHeader) {
        isHeader = false;
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) continue;

      const [dateStr, storeNbr, itemNbr, unitSalesStr, promoStr] = trimmed.split(',');
      const storeId = storeIdByCode.get(storeNbr);
      const productId = productIdBySku.get(itemNbr);
      if (!storeId || !productId) continue;

      const onPromotion =
        promoStr === 'True' || promoStr === 'true' || promoStr === '1';

      chunk.push({
        saleDate: new Date(`${dateStr}T00:00:00.000Z`),
        storeId,
        productId,
        unitSales: Number.parseFloat(unitSalesStr),
        onPromotion,
      });

      if (chunk.length >= CHUNK_SIZE) {
        await prisma.salesHistory.createMany({
          data: chunk,
          skipDuplicates: true,
        });
        processed += chunk.length;
        chunk = [];
      }
    }

    if (chunk.length > 0) {
      await prisma.salesHistory.createMany({
        data: chunk,
        skipDuplicates: true,
      });
      processed += chunk.length;
    }

    const [salesCount, contextCount, storeCount, productCount, userCount] = await Promise.all([
      prisma.salesHistory.count(),
      prisma.storeDailyContext.count(),
      prisma.store.count(),
      prisma.product.count(),
      prisma.user.count(),
    ]);

    console.log(
      `Import complete (streamed ${processed} rows): stores=${storeCount}, products=${productCount}, users=${userCount}, sales_history=${salesCount}, store_daily_context=${contextCount}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
