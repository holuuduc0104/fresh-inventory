import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Prisma, PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '../..');

const API_BASE = (process.env.API_URL ?? 'http://127.0.0.1:3001').replace(/\/+$/, '');
const MANAGER_EMAIL = process.env.REPLAY_MANAGER_EMAIL ?? 'manager@freshinventory.local';
const PURCHASING_EMAIL = process.env.REPLAY_PURCHASING_EMAIL ?? 'purchasing@freshinventory.local';
const PASSWORD = process.env.REPLAY_PASSWORD ?? 'Admin@12345';

function parseArgs(argv: string[]): { days: number; seedMode: 'default' | 'spread' } {
  let days = 28;
  let seedMode: 'default' | 'spread' = 'default';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--days' && argv[i + 1]) {
      days = Number(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--days=')) {
      days = Number(arg.slice('--days='.length));
    } else if (arg === '--seed-mode' && argv[i + 1]) {
      const m = argv[i + 1];
      if (m !== 'default' && m !== 'spread') throw new Error(`Invalid --seed-mode: ${m}`);
      seedMode = m;
      i += 1;
    } else if (arg.startsWith('--seed-mode=')) {
      const m = arg.slice('--seed-mode='.length);
      if (m !== 'default' && m !== 'spread') throw new Error(`Invalid --seed-mode: ${m}`);
      seedMode = m;
    }
  }
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`Invalid --days value: ${days}`);
  }
  return { days, seedMode };
}

async function apiJson<T>(
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${API_BASE}${urlPath}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${options.method ?? 'GET'} ${urlPath} failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as T;
}

interface SimRow {
  scope: string;
  n_series: number;
  fill_rate: number;
  waste_rate: number;
  avg_inventory_units: number;
  total_cost: number;
  total_demanded: number;
  total_sold: number;
  total_lost: number;
  total_expired: number;
  total_received: number;
}

function loadSimC2Baseline(): Map<string, SimRow> {
  const csvPath = path.join(REPO_ROOT, 'ml', 'artifacts', 'metrics', 'simulation_results.csv');
  const lines = fs.readFileSync(csvPath, 'utf-8').trim().split(/\r?\n/);
  const headers = lines[0].split(',');
  const out = new Map<string, SimRow>();

  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',');
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? '';
    });
    if (rec.scenario === 'base' && rec.policy === 'proposed_lgbm_tuned') {
      out.set(rec.scope, {
        scope: rec.scope,
        n_series: Number(rec.n_series),
        fill_rate: Number(rec.fill_rate),
        waste_rate: Number(rec.waste_rate),
        avg_inventory_units: Number(rec.avg_inventory_units),
        total_cost: Number(rec.total_cost),
        total_demanded: Number(rec.total_demanded),
        total_sold: Number(rec.total_sold),
        total_lost: Number(rec.total_lost),
        total_expired: Number(rec.total_expired),
        total_received: Number(rec.total_received),
      });
    }
  }
  return out;
}

async function main() {
  const { days, seedMode } = parseArgs(process.argv.slice(2));
  const prisma = new PrismaClient();

  try {
    const bdSetting = await prisma.systemSetting.findUnique({ where: { key: 'business_date' } });
    const startBd = bdSetting?.value ?? '2017-07-18';
    const startDate = new Date(`${startBd.slice(0, 10)}T00:00:00.000Z`);

    // Capture initial usable stock at start of simulation (same as simulator.py init_stock included in total_received)
    const initialBatches = await prisma.inventoryBatch.findMany({
      where: { quantityOnHand: { gt: 0 }, expiryDate: { gt: startDate } },
      include: { product: { select: { category: true } } },
    });
    const initStockByFamily = new Map<string, Prisma.Decimal>();
    let initStockTotal = new Prisma.Decimal(0);
    for (const b of initialBatches) {
      const q = new Prisma.Decimal(b.quantityOnHand);
      initStockTotal = initStockTotal.add(q);
      const fam = b.product.category;
      initStockByFamily.set(fam, (initStockByFamily.get(fam) ?? new Prisma.Decimal(0)).add(q));
    }

    const managerLogin = await apiJson<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: { email: MANAGER_EMAIL, password: PASSWORD },
    });
    const purchasingLogin = await apiJson<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: { email: PURCHASING_EMAIL, password: PASSWORD },
    });
    const mToken = managerLogin.accessToken;
    const pToken = purchasingLogin.accessToken;

    const dailyRows: Array<{
      day: number;
      business_date: string;
      approved_recs: number;
      pos_created: number;
      ordered_qty: number;
      sales: number;
      fulfilled: number;
      lost: number;
      expired: number;
      received: number;
      closing_stock: number;
      fill_rate: number;
      flag_normal: number;
      flag_stockout: number;
      flag_overstock: number;
      flag_expiry: number;
    }> = [];

    for (let day = 1; day <= days; day += 1) {
      // 1. Run forecast
      await apiJson<{ run: { id: number } }>('/forecast-runs', { method: 'POST', token: mToken });

      const dashRes = await apiJson<{
        recommendations: { by_risk_flag: Record<string, number> };
      }>('/dashboard/summary', { token: mToken });

      // 2. Bulk-approve all pending recommendations with qty > 0
      const pendingPositiveIds: number[] = [];
      let page = 1;
      while (true) {
        const pageRes = await apiJson<{
          items: Array<{ id: number; recommendedQty: string | number; finalQty: string | number | null }>;
          total: number;
        }>(`/recommendations?status=pending&page=${page}&limit=100`, { token: mToken });
        for (const r of pageRes.items) {
          const q = Number(r.finalQty ?? r.recommendedQty);
          if (q > 0) pendingPositiveIds.push(r.id);
        }
        if (page * 100 >= pageRes.total || pageRes.items.length === 0) break;
        page += 1;
      }

      let approvedCount = 0;
      for (let i = 0; i < pendingPositiveIds.length; i += 200) {
        const chunk = pendingPositiveIds.slice(i, i + 200);
        const bulkRes = await apiJson<{ approved: number[] }>('/recommendations/bulk-approve', {
          method: 'POST',
          token: mToken,
          body: { ids: chunk },
        });
        approvedCount += bulkRes.approved.length;
      }

      // 3. Create one PO per (store, expected_delivery_date) group
      const readyRes = await apiJson<{
        groups: Array<{
          store_id: number;
          recommendation_ids: number[];
        }>;
      }>('/purchase-orders/ready', { token: pToken });

      let posCreated = 0;
      let orderedQtyTotal = 0;
      for (const grp of readyRes.groups) {
        if (grp.recommendation_ids.length === 0) continue;
        const po = await apiJson<{
          id: number;
          items: Array<{ quantity: number }>;
        }>('/purchase-orders', {
          method: 'POST',
          token: pToken,
          body: { store_id: grp.store_id, recommendation_ids: grp.recommendation_ids },
        });
        posCreated += 1;
        orderedQtyTotal += po.items.reduce((acc, it) => acc + it.quantity, 0);
      }

      // 4. Close day with auto_receive_due = true
      const closeRes = await apiJson<{
        business_date: string;
        totals: {
          sales_units: number;
          fulfilled_units: number;
          lost_units: number;
          expired_units: number;
          received_units: number;
          closing_stock: number;
          fill_rate: number;
        };
      }>('/system/close-day', {
        method: 'POST',
        token: mToken,
        body: { auto_receive_due: true },
      });

      const negCount = await prisma.inventoryBatch.count({
        where: { quantityOnHand: { lt: 0 } },
      });
      if (negCount > 0) {
        throw new Error(`Negative stock on day ${day}`);
      }

      const flags = dashRes.recommendations.by_risk_flag;
      dailyRows.push({
        day,
        business_date: closeRes.business_date,
        approved_recs: approvedCount,
        pos_created: posCreated,
        ordered_qty: Number(orderedQtyTotal.toFixed(3)),
        sales: closeRes.totals.sales_units,
        fulfilled: closeRes.totals.fulfilled_units,
        lost: closeRes.totals.lost_units,
        expired: closeRes.totals.expired_units,
        received: closeRes.totals.received_units,
        closing_stock: closeRes.totals.closing_stock,
        fill_rate: closeRes.totals.fill_rate,
        flag_normal: flags.normal ?? 0,
        flag_stockout: flags.stockout ?? 0,
        flag_overstock: flags.overstock ?? 0,
        flag_expiry: flags.expiry ?? 0,
      });
    }

    // Write CSV to docs/replay/replay-28d.csv
    const replayDir = path.join(REPO_ROOT, 'docs', 'replay');
    fs.mkdirSync(replayDir, { recursive: true });
    const csvHeader = [
      'day',
      'business_date',
      'approved_recs',
      'pos_created',
      'ordered_qty',
      'sales',
      'fulfilled',
      'lost',
      'expired',
      'received',
      'closing_stock',
      'fill_rate',
      'flag_normal',
      'flag_stockout',
      'flag_overstock',
      'flag_expiry',
    ].join(',');
    const csvBody = dailyRows
      .map((r) =>
        [
          r.day,
          r.business_date,
          r.approved_recs,
          r.pos_created,
          r.ordered_qty,
          r.sales,
          r.fulfilled,
          r.lost,
          r.expired,
          r.received,
          r.closing_stock,
          r.fill_rate,
          r.flag_normal,
          r.flag_stockout,
          r.flag_overstock,
          r.flag_expiry,
        ].join(','),
      )
      .join('\n');
    const csvPath = path.join(replayDir, 'replay-28d.csv');
    fs.writeFileSync(csvPath, `${csvHeader}\n${csvBody}\n`, 'utf-8');

    // Compute 28-day aggregate metrics from daily_closings using simulator.py definitions
    const closings = await prisma.dailyClosing.findMany({
      include: { product: { select: { category: true } } },
    });
    const defaultParams = await prisma.productParameter.findMany({
      where: { storeId: null },
      include: { product: { select: { category: true } } },
    });
    const costByFamily = new Map<string, { shortage: number; waste: number }>();
    for (const p of defaultParams) {
      costByFamily.set(p.product.category, {
        shortage: Number(p.shortageCost),
        waste: Number(p.wasteCost),
      });
    }

    const famStats = new Map<
      string,
      {
        series: Set<string>;
        rowCount: number;
        sales: Prisma.Decimal;
        fulfilled: Prisma.Decimal;
        lost: Prisma.Decimal;
        expired: Prisma.Decimal;
        received: Prisma.Decimal;
        closingSum: Prisma.Decimal;
      }
    >();

    for (const c of closings) {
      const fam = c.product.category;
      let st = famStats.get(fam);
      if (!st) {
        st = {
          series: new Set<string>(),
          rowCount: 0,
          sales: new Prisma.Decimal(0),
          fulfilled: new Prisma.Decimal(0),
          lost: new Prisma.Decimal(0),
          expired: new Prisma.Decimal(0),
          received: new Prisma.Decimal(0),
          closingSum: new Prisma.Decimal(0),
        };
        famStats.set(fam, st);
      }
      st.series.add(`${c.storeId}|${c.productId}`);
      st.rowCount += 1;
      st.sales = st.sales.add(c.salesUnits);
      st.fulfilled = st.fulfilled.add(c.fulfilledUnits);
      st.lost = st.lost.add(c.lostUnits);
      st.expired = st.expired.add(c.expiredUnits);
      st.received = st.received.add(c.receivedUnits);
      st.closingSum = st.closingSum.add(c.closingStock);
    }

    const simC2 = loadSimC2Baseline();
    const comparison: Array<Record<string, unknown>> = [];

    let ovSales = new Prisma.Decimal(0);
    let ovFulfilled = new Prisma.Decimal(0);
    let ovLost = new Prisma.Decimal(0);
    let ovExpired = new Prisma.Decimal(0);
    let ovReceived = new Prisma.Decimal(0);
    let ovClosingSum = new Prisma.Decimal(0);
    let ovCost = 0;
    let ovRowCount = 0;

    for (const [fam, st] of Array.from(famStats.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      const initFam = initStockByFamily.get(fam) ?? new Prisma.Decimal(0);
      const totalRecvFam = initFam.add(st.received);
      const costs = costByFamily.get(fam) ?? { shortage: 0, waste: 0 };
      const famCost =
        Number(st.lost.toFixed(3)) * costs.shortage +
        Number(st.expired.toFixed(3)) * costs.waste;

      const fillRate = st.sales.gt(0) ? Number(st.fulfilled.div(st.sales).toFixed(6)) : 1;
      const wasteRate = totalRecvFam.gt(0) ? Number(st.expired.div(totalRecvFam).toFixed(6)) : 0;
      const avgInv = st.rowCount > 0 ? Number(st.closingSum.div(st.rowCount).toFixed(4)) : 0;

      const c2 = simC2.get(fam);
      comparison.push({
        scope: fam,
        replay_fill_rate: fillRate,
        sim_c2_fill_rate: c2?.fill_rate ?? null,
        fill_diff_pp: c2 ? Number(((fillRate - c2.fill_rate) * 100).toFixed(2)) : null,
        replay_waste_rate: wasteRate,
        sim_c2_waste_rate: c2?.waste_rate ?? null,
        waste_diff_pp: c2 ? Number(((wasteRate - c2.waste_rate) * 100).toFixed(2)) : null,
        replay_avg_inv: avgInv,
        sim_c2_avg_inv: c2?.avg_inventory_units ?? null,
        replay_cost: Number(famCost.toFixed(2)),
        sim_c2_cost: c2?.total_cost ?? null,
        cost_diff_pct: c2
          ? Number((((famCost - c2.total_cost) / c2.total_cost) * 100).toFixed(2))
          : null,
        replay_sales: Number(st.sales.toFixed(2)),
        replay_lost: Number(st.lost.toFixed(2)),
        replay_expired: Number(st.expired.toFixed(2)),
        replay_total_received: Number(totalRecvFam.toFixed(2)),
      });

      ovSales = ovSales.add(st.sales);
      ovFulfilled = ovFulfilled.add(st.fulfilled);
      ovLost = ovLost.add(st.lost);
      ovExpired = ovExpired.add(st.expired);
      ovReceived = ovReceived.add(st.received);
      ovClosingSum = ovClosingSum.add(st.closingSum);
      ovCost += famCost;
      ovRowCount += st.rowCount;
    }

    const ovTotalRecv = initStockTotal.add(ovReceived);
    const ovFill = ovSales.gt(0) ? Number(ovFulfilled.div(ovSales).toFixed(6)) : 1;
    const ovWaste = ovTotalRecv.gt(0) ? Number(ovExpired.div(ovTotalRecv).toFixed(6)) : 0;
    const ovAvgInv = ovRowCount > 0 ? Number(ovClosingSum.div(ovRowCount).toFixed(4)) : 0;
    const ovC2 = simC2.get('OVERALL');

    const overallRow = {
      scope: 'OVERALL',
      replay_fill_rate: ovFill,
      sim_c2_fill_rate: ovC2?.fill_rate ?? null,
      fill_diff_pp: ovC2 ? Number(((ovFill - ovC2.fill_rate) * 100).toFixed(2)) : null,
      replay_waste_rate: ovWaste,
      sim_c2_waste_rate: ovC2?.waste_rate ?? null,
      waste_diff_pp: ovC2 ? Number(((ovWaste - ovC2.waste_rate) * 100).toFixed(2)) : null,
      replay_avg_inv: ovAvgInv,
      sim_c2_avg_inv: ovC2?.avg_inventory_units ?? null,
      replay_cost: Number(ovCost.toFixed(2)),
      sim_c2_cost: ovC2?.total_cost ?? null,
      cost_diff_pct: ovC2
        ? Number((((ovCost - ovC2.total_cost) / ovC2.total_cost) * 100).toFixed(2))
        : null,
      replay_sales: Number(ovSales.toFixed(2)),
      replay_lost: Number(ovLost.toFixed(2)),
      replay_expired: Number(ovExpired.toFixed(2)),
      replay_total_received: Number(ovTotalRecv.toFixed(2)),
    };

    const thresholdExceeded =
      ovC2 !== undefined &&
      (Math.abs(ovFill - ovC2.fill_rate) > 0.015 ||
        Math.abs(ovWaste - ovC2.waste_rate) > 0.015 ||
        Math.abs(ovCost - ovC2.total_cost) / ovC2.total_cost > 0.1);

    console.log(
      JSON.stringify(
        {
          days,
          seedMode,
          initial_stock_total: Number(initStockTotal.toFixed(3)),
          csv_path: csvPath,
          threshold_exceeded: thresholdExceeded,
          overall: overallRow,
          by_family: comparison,
          daily_rows: dailyRows,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
