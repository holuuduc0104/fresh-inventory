import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const API_BASE = (process.env.API_URL ?? 'http://127.0.0.1:3001').replace(/\/+$/, '');
const MANAGER_EMAIL = process.env.REPLAY_MANAGER_EMAIL ?? 'manager@freshinventory.local';
const PURCHASING_EMAIL = process.env.REPLAY_PURCHASING_EMAIL ?? 'purchasing@freshinventory.local';
const PASSWORD = process.env.REPLAY_PASSWORD ?? 'Admin@12345';

async function apiJson<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${options.method ?? 'GET'} ${path} failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as T;
}

async function main() {
  const prisma = new PrismaClient();
  try {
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

    const results: Array<Record<string, unknown>> = [];

    for (let day = 1; day <= 3; day += 1) {
      // 1. Run forecast
      const runRes = await apiJson<{
        run: { id: number; originDate: string };
        recommendations_count: number;
      }>('/forecast-runs', { method: 'POST', token: mToken });

      // Read dashboard summary for risk flag distribution & open POs before ordering
      const dashBefore = await apiJson<{
        recommendations: { by_risk_flag: Record<string, number> };
        open_purchase_orders: { count: number; units_remaining: number };
      }>('/dashboard/summary', { token: mToken });

      // 2. Collect all pending recommendations with qty > 0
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

      // 3. Purchasing: GET /purchase-orders/ready and create PO per store
      const readyRes = await apiJson<{
        stores: Array<{
          store_id: number;
          recommendations: Array<{ id: number }>;
        }>;
      }>('/purchase-orders/ready', { token: pToken });

      let posCreated = 0;
      let orderedQtyTotal = 0;
      for (const s of readyRes.stores) {
        const recIds = s.recommendations.map((r) => r.id);
        if (recIds.length === 0) continue;
        const po = await apiJson<{
          id: number;
          items: Array<{ quantity: number }>;
        }>('/purchase-orders', {
          method: 'POST',
          token: pToken,
          body: { store_id: s.store_id, recommendation_ids: recIds },
        });
        posCreated += 1;
        orderedQtyTotal += po.items.reduce((acc, it) => acc + it.quantity, 0);
      }

      // 4. Close day with auto_receive_due = true
      const closeRes = await apiJson<{
        business_date: string;
        previous_business_date: string;
        auto_received_pos_count: number;
        totals: {
          sales_units: number;
          fulfilled_units: number;
          lost_units: number;
          expired_units: number;
          received_units: number;
          fill_rate: number;
        };
      }>('/system/close-day', {
        method: 'POST',
        token: mToken,
        body: { auto_receive_due: true },
      });

      // Check invariants: no negative stock, no duplicate receipt per PO item
      const negCount = await prisma.inventoryBatch.count({
        where: { quantityOnHand: { lt: 0 } },
      });
      if (negCount > 0) {
        throw new Error(`Negative stock detected on day ${day}: ${negCount} batches`);
      }

      const dupReceipts = await prisma.$queryRaw<Array<{ purchase_order_item_id: number; c: bigint }>>`
        SELECT purchase_order_item_id, COUNT(*) AS c
        FROM inventory_batches
        WHERE purchase_order_item_id IS NOT NULL
        GROUP BY purchase_order_item_id
        HAVING COUNT(*) > 1
      `;
      if (dupReceipts.length > 0) {
        throw new Error(`Duplicate receipt batches detected on day ${day}`);
      }

      const onOrderCheck = await prisma.replenishmentRecommendation.findMany({
        where: { runId: runRes.run.id },
        select: { explanation: true },
      });
      const withOnOrderCount = onOrderCheck.filter(
        (r) => !r.explanation.includes('on order 0.0'),
      ).length;

      results.push({
        day,
        forecast_origin: closeRes.previous_business_date,
        closed_date: closeRes.business_date,
        approved_recs: approvedCount,
        pos_created: posCreated,
        ordered_qty: Number(orderedQtyTotal.toFixed(3)),
        open_pos_before_order: dashBefore.open_purchase_orders.count,
        open_units_before_order: dashBefore.open_purchase_orders.units_remaining,
        series_with_nonzero_on_order: withOnOrderCount,
        sales: closeRes.totals.sales_units,
        fulfilled: closeRes.totals.fulfilled_units,
        lost: closeRes.totals.lost_units,
        expired: closeRes.totals.expired_units,
        received: closeRes.totals.received_units,
        fill_rate: closeRes.totals.fill_rate,
        risk_flags: dashBefore.recommendations.by_risk_flag,
      });

      if (closeRes.totals.fill_rate < 0.5) {
        console.error(JSON.stringify({ anomaly: 'fill_rate < 0.5', results }, null, 2));
        process.exit(2);
      }
    }

    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
