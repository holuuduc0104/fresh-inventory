import http from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PurchaseOrderStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Purchase Orders, PO-Linked Receipts & on_order Forecasts (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let managerToken: string;
  let purchasingToken: string;
  let stubServer: http.Server;
  let lastMlPayload: {
    origin_date: string;
    items: Array<{ store_nbr: number; item_nbr: number; usable_stock: number; on_order: number }>;
  } | null = null;

  const prevMlUrl = process.env.ML_SERVICE_URL;

  async function loginAs(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'Admin@12345' })
      .expect(200);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    stubServer = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            model_name: 'lgbm_quantile',
            model_version: 'stub-v1',
            last_sales_date: '2017-08-15',
          }),
        );
        return;
      }
      if (req.method === 'POST' && req.url === '/forecast/run') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          lastMlPayload = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as typeof lastMlPayload;
          const forecasts = lastMlPayload!.items.flatMap((it) =>
            [1, 2, 3, 4, 5, 6, 7].map((h) => ({
              store_nbr: it.store_nbr,
              item_nbr: it.item_nbr,
              horizon: h,
              p10: 5,
              p50: 10,
              p90: 16,
            })),
          );
          const recommendations = lastMlPayload!.items.map((it, idx) => ({
            store_nbr: it.store_nbr,
            item_nbr: it.item_nbr,
            recommended_qty: idx === 0 ? 0 : 12,
            unrounded_capped_order: idx === 0 ? 0 : 10,
            rounding_excess: idx === 0 ? 0 : 2,
            target_service_level: 0.6,
            expected_cover_demand_mean: 20,
            expected_cover_demand_std: 4,
            usable_stock: it.usable_stock,
            on_order: it.on_order,
            order_up_to_level: 22,
            cover_days: 2,
            coverage_days: 1,
            risk_flag: idx === 0 ? 'normal' : 'stockout',
            explanation: 'stub',
          }));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              origin_date: lastMlPayload!.origin_date,
              model_version: 'stub-v1',
              forecasts,
              recommendations,
              skipped: [],
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      stubServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = stubServer.address() as AddressInfo;
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${addr.port}`;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    await resetTestOperationalData(prisma);

    adminToken = await loginAs('admin@freshinventory.local');
    managerToken = await loginAs('manager@freshinventory.local');
    purchasingToken = await loginAs('purchasing@freshinventory.local');
  });

  afterEach(async () => {
    lastMlPayload = null;
    await resetTestOperationalData(prisma);
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => stubServer.close(() => resolve()));
    if (prevMlUrl === undefined) delete process.env.ML_SERVICE_URL;
    else process.env.ML_SERVICE_URL = prevMlUrl;
  });

  it('supports /ready grouping, PO creation, validation (400/403/409), purchase_order_id, and cancel/re-order', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const store1 = stores[0];
    const store2 = stores[1];

    // Run forecast
    const run1 = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const recsRun1 = await prisma.replenishmentRecommendation.findMany({
      where: { runId: run1.body.run.id },
      orderBy: { id: 'asc' },
    });

    const store1ZeroRec = recsRun1.find((r) => r.storeId === store1.id && Number(r.recommendedQty) === 0)!;
    const store1PosRecs = recsRun1.filter((r) => r.storeId === store1.id && Number(r.recommendedQty) > 0);
    const store2PosRec = recsRun1.find((r) => r.storeId === store2.id && Number(r.recommendedQty) > 0)!;

    // Edit one positive rec to 18 before approving
    await request(app.getHttpServer())
      .patch(`/recommendations/${store1PosRecs[0].id}/edit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ quantity: 18, reason: 'Weekend demand bump' })
      .expect(200);

    // Approve zero-qty rec, 2 store1 recs, and 1 store2 rec
    await request(app.getHttpServer())
      .post('/recommendations/bulk-approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        ids: [store1ZeroRec.id, store1PosRecs[0].id, store1PosRecs[1].id, store2PosRec.id],
      })
      .expect(200);

    // GET /purchase-orders/ready groups by (store_id, expected_delivery_date) and skips zero-qty
    const readyRes = await request(app.getHttpServer())
      .get('/purchase-orders/ready')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(readyRes.body.skipped_zero_qty_count).toBe(1);
    const readyStore1Groups = readyRes.body.groups.filter(
      (g: { store_id: number }) => g.store_id === store1.id,
    );
    const readyStore1 = readyStore1Groups[0];
    expect(readyStore1.item_count).toBeGreaterThanOrEqual(2);
    expect(readyStore1.recommendation_ids).toContain(store1PosRecs[0].id);

    // Manager (M) gets 403 on POST /purchase-orders
    await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ store_id: store1.id, recommendation_ids: [store1PosRecs[0].id] })
      .expect(403);

    // Zero-qty line -> 400
    await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [store1ZeroRec.id] })
      .expect(400);

    // Cross-store recommendation -> 400
    await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [store1PosRecs[0].id, store2PosRec.id] })
      .expect(400);

    // Set store-level leadTimeDays = 3 on BOTH store1PosRecs[0] and [1] so they share delivery date +3
    for (const prodId of [store1PosRecs[0].productId, store1PosRecs[1].productId]) {
      await request(app.getHttpServer())
        .post('/product-parameters')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          product_id: prodId,
          store_id: store1.id,
          lead_time_days: 3,
          shelf_life_days: 5,
          shortage_cost: 2.5,
          waste_cost: 1.5,
          order_multiple: 6,
        })
        .expect(201);
    }

    // Create PO successfully (P)
    const poRes = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store1.id,
        recommendation_ids: [store1PosRecs[0].id, store1PosRecs[1].id],
      })
      .expect(201);

    expect(poRes.body.status).toBe(PurchaseOrderStatus.ordered);
    expect(poRes.body.po_number).toBe(`PO-${String(poRes.body.id).padStart(6, '0')}`);
    expect(poRes.body.orderDate.slice(0, 10)).toBe('2017-07-18');
    expect(poRes.body.expectedDeliveryDate.slice(0, 10)).toBe('2017-07-21'); // +3 days max lead time
    expect(poRes.body.items[0].quantity).toBe(18);
    expect(poRes.body.items[1].quantity).toBe(12);

    // GET /recommendations exposes purchase_order_id
    const recListRes = await request(app.getHttpServer())
      .get(`/recommendations?store_id=${store1.id}&status=approved`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const attached = recListRes.body.items.find((r: { id: number }) => r.id === store1PosRecs[0].id);
    expect(attached.purchase_order_id).toBe(poRes.body.id);

    // Duplicate PO creation -> 409
    await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [store1PosRecs[0].id] })
      .expect(409);

    // GET /purchase-orders and GET /purchase-orders/:id
    const listRes = await request(app.getHttpServer())
      .get(`/purchase-orders?store_id=${store1.id}&status=ordered`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(listRes.body.total).toBe(1);
    expect(listRes.body.items[0].total_quantity).toBe(30);
    expect(listRes.body.items[0].remaining_quantity).toBe(30);

    const detailRes = await request(app.getHttpServer())
      .get(`/purchase-orders/${poRes.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(detailRes.body.items.length).toBe(2);

    // M gets 403 on cancel
    await request(app.getHttpServer())
      .patch(`/purchase-orders/${poRes.body.id}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Cancel unreceived PO -> 200 and recommendation can be re-ordered
    const cancelRes = await request(app.getHttpServer())
      .patch(`/purchase-orders/${poRes.body.id}/cancel`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(cancelRes.body.status).toBe(PurchaseOrderStatus.cancelled);

    const po2Res = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [store1PosRecs[0].id] })
      .expect(201);
    expect(po2Res.body.id).not.toBe(poRes.body.id);

    // New forecast supersedes run1 -> store2PosRec (from run1) returns 409 "run superseded"
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const supRes = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store2.id, recommendation_ids: [store2PosRec.id] })
      .expect(409);
    expect(String(supRes.body.message).toLowerCase()).toContain('run superseded');
  });

  it('links goods receipts to PO items (partial -> received, 400 over-receive, 409 cancelled) and passes real on_order to ML', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const store1 = stores[0];

    const run1 = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const recs = await prisma.replenishmentRecommendation.findMany({
      where: { runId: run1.body.run.id, storeId: store1.id },
      include: { product: true },
      orderBy: { id: 'asc' },
    });
    const posRec = recs.find((r) => Number(r.recommendedQty) > 0)!;

    await request(app.getHttpServer())
      .patch(`/recommendations/${posRec.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    const poRes = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [posRec.id] })
      .expect(201);

    const poId = poRes.body.id as number;
    const poItemId = poRes.body.items[0].id as number;
    const prodId = posRec.productId;

    // 1. Forecast while PO is ordered (qty=12) -> ML receives on_order = 12
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    const mlBefore = lastMlPayload!.items.find(
      (i) => i.store_nbr === Number(store1.code) && i.item_nbr === Number(posRec.product.sku),
    );
    expect(mlBefore?.on_order).toBe(12);

    // 2. Partial receipt of 5 -> PO becomes partially_received, batch links purchaseOrderItemId
    const rec1 = await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store1.id,
        product_id: prodId,
        quantity: 5,
        purchase_order_item_id: poItemId,
      })
      .expect(201);
    expect(rec1.body.items[0].purchaseOrderItemId).toBe(poItemId);

    const poAfterPartial = await request(app.getHttpServer())
      .get(`/purchase-orders/${poId}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(poAfterPartial.body.status).toBe(PurchaseOrderStatus.partially_received);
    expect(poAfterPartial.body.items[0].received_quantity).toBe(5);
    expect(poAfterPartial.body.items[0].remaining_quantity).toBe(7);

    // Cannot cancel partially received PO (409)
    await request(app.getHttpServer())
      .patch(`/purchase-orders/${poId}/cancel`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(409);

    // Over-receipt (8 > remaining 7) -> 400
    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store1.id,
        product_id: prodId,
        quantity: 8,
        purchase_order_item_id: poItemId,
      })
      .expect(400);

    // Forecast while partially received -> ML receives on_order = 7
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    const mlPartial = lastMlPayload!.items.find(
      (i) => i.store_nbr === Number(store1.code) && i.item_nbr === Number(posRec.product.sku),
    );
    expect(mlPartial?.on_order).toBe(7);

    // 3. Receive remaining 7 -> PO becomes received
    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store1.id,
        product_id: prodId,
        quantity: 7,
        purchase_order_item_id: poItemId,
      })
      .expect(201);

    const poAfterFull = await request(app.getHttpServer())
      .get(`/purchase-orders/${poId}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(poAfterFull.body.status).toBe(PurchaseOrderStatus.received);
    expect(poAfterFull.body.items[0].remaining_quantity).toBe(0);

    // Further receipt against received PO -> 409
    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store1.id,
        product_id: prodId,
        quantity: 1,
        purchase_order_item_id: poItemId,
      })
      .expect(409);

    // Forecast after full receipt -> ML receives on_order = 0
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    const mlFull = lastMlPayload!.items.find(
      (i) => i.store_nbr === Number(store1.code) && i.item_nbr === Number(posRec.product.sku),
    );
    expect(mlFull?.on_order).toBe(0);
  });

  it('splits /ready by (store, expected_delivery_date), rejects mixed delivery dates (400), and auto-receives L=1 before L=2 in close-day', async () => {
    const store1 = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });

    const run1 = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const store1Recs = await prisma.replenishmentRecommendation.findMany({
      where: { runId: run1.body.run.id, storeId: store1.id },
      orderBy: { id: 'asc' },
    });
    const posRecs = store1Recs.filter((r) => Number(r.recommendedQty) > 0);
    const recLead1 = posRecs[0];
    const recLead2 = posRecs[1];

    // Configure distinct lead times: 1 day vs 2 days on same store
    await request(app.getHttpServer())
      .post('/product-parameters')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        product_id: recLead1.productId,
        store_id: store1.id,
        lead_time_days: 1,
        shelf_life_days: 4,
        shortage_cost: 2.5,
        waste_cost: 1.8,
        order_multiple: 6,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/product-parameters')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        product_id: recLead2.productId,
        store_id: store1.id,
        lead_time_days: 2,
        shelf_life_days: 7,
        shortage_cost: 2.8,
        waste_cost: 1.9,
        order_multiple: 6,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/recommendations/bulk-approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ids: [recLead1.id, recLead2.id] })
      .expect(200);

    // /ready returns 2 separate groups for store1
    const readyRes = await request(app.getHttpServer())
      .get('/purchase-orders/ready')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);

    const groups = readyRes.body.groups as Array<{
      store_id: number;
      expected_delivery_date: string;
      lead_time_days: number;
      recommendation_ids: number[];
    }>;
    expect(groups.length).toBe(2);
    expect(groups[0]).toMatchObject({
      store_id: store1.id,
      expected_delivery_date: '2017-07-19',
      lead_time_days: 1,
      recommendation_ids: [recLead1.id],
    });
    expect(groups[1]).toMatchObject({
      store_id: store1.id,
      expected_delivery_date: '2017-07-20',
      lead_time_days: 2,
      recommendation_ids: [recLead2.id],
    });

    // Mixing both groups in POST /purchase-orders -> 400 mentioning conflicting dates & /ready
    const mixedRes = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [recLead1.id, recLead2.id] })
      .expect(400);
    expect(String(mixedRes.body.message)).toContain('2017-07-19');
    expect(String(mixedRes.body.message)).toContain('2017-07-20');
    expect(String(mixedRes.body.message)).toContain('/ready');

    // Create each group separately -> 201 with exact expectedDeliveryDate
    const po1 = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [recLead1.id] })
      .expect(201);
    expect(po1.body.expectedDeliveryDate.slice(0, 10)).toBe('2017-07-19');

    const po2 = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [recLead2.id] })
      .expect(201);
    expect(po2.body.expectedDeliveryDate.slice(0, 10)).toBe('2017-07-20');

    // Ensure sales_history exists for 2017-07-19 and 2017-07-20 so close-day can advance from 2017-07-18
    for (const dStr of ['2017-07-19', '2017-07-20']) {
      await prisma.salesHistory.upsert({
        where: {
          storeId_productId_saleDate: {
            storeId: store1.id,
            productId: recLead1.productId,
            saleDate: new Date(`${dStr}T00:00:00.000Z`),
          },
        },
        update: { unitSales: 5 },
        create: {
          storeId: store1.id,
          productId: recLead1.productId,
          saleDate: new Date(`${dStr}T00:00:00.000Z`),
          unitSales: 5,
        },
      });
    }

    // Close day 1 (D = 2017-07-19) -> receives PO1 (lead 1), leaves PO2 (lead 2) ordered
    const close1 = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ auto_receive_due: true })
      .expect(200);
    expect(close1.body.business_date).toBe('2017-07-19');
    expect(close1.body.auto_received_pos_count).toBe(1);

    const po1After1 = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po1.body.id } });
    const po2After1 = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po2.body.id } });
    expect(po1After1.status).toBe(PurchaseOrderStatus.received);
    expect(po2After1.status).toBe(PurchaseOrderStatus.ordered);

    // Close day 2 (D = 2017-07-20) -> receives PO2 (lead 2)
    const close2 = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ auto_receive_due: true })
      .expect(200);
    expect(close2.body.business_date).toBe('2017-07-20');
    expect(close2.body.auto_received_pos_count).toBe(1);

    const po2After2 = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po2.body.id } });
    expect(po2After2.status).toBe(PurchaseOrderStatus.received);
  });

  it('exposes additive UI fields on /ready, GET /purchase-orders, and GET /purchase-orders/:id (including receipts)', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' } });
    const store1 = stores[0];
    const prod1 = prods[0];

    await prisma.productParameter.upsert({
      where: { productId_storeId: { productId: prod1.id, storeId: store1.id } },
      update: { leadTimeDays: 1, shelfLifeDays: 4 },
      create: {
        productId: prod1.id,
        storeId: store1.id,
        leadTimeDays: 1,
        shelfLifeDays: 4,
        shortageCost: 2,
        wasteCost: 1,
        orderMultiple: 1,
      },
    });

    const run = await prisma.forecastRun.create({
      data: {
        status: 'succeeded',
        triggerType: 'manual',
        modelName: 'lgbm_quantile',
        modelVersion: 'test-v1',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });

    const rec = await prisma.replenishmentRecommendation.create({
      data: {
        runId: run.id,
        storeId: store1.id,
        productId: prod1.id,
        recommendationDate: new Date('2017-07-18T00:00:00.000Z'),
        recommendedQty: 12,
        finalQty: 15,
        coverDays: 2,
        usableStock: 3,
        orderUpToLevel: 18,
        targetServiceLevel: 0.7,
        riskFlag: 'stockout',
        explanation: 'test',
        status: 'approved',
      },
    });

    const readyRes = await request(app.getHttpServer())
      .get('/purchase-orders/ready')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(readyRes.body.groups.length).toBe(1);
    const readyRec = readyRes.body.groups[0].recommendations[0];
    expect(readyRec.recommended_qty).toBe(12);
    expect(readyRec.final_qty).toBe(15);
    expect(readyRec.product.family).toBe(prod1.category);

    const created = await request(app.getHttpServer())
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, recommendation_ids: [rec.id] })
      .expect(201);

    // Partial receipt so receipts[] is populated
    const poItemId = created.body.items[0].id as number;
    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        items: [
          {
            store_id: store1.id,
            product_id: prod1.id,
            quantity: 6,
            purchase_order_item_id: poItemId,
          },
        ],
      })
      .expect(201);

    const listRes = await request(app.getHttpServer())
      .get('/purchase-orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const row = listRes.body.items.find((r: { id: number }) => r.id === created.body.id);
    expect(row).toBeDefined();
    expect(row.lines_count).toBe(1);
    expect(row.units_ordered).toBe(15);
    expect(row.units_received).toBe(6);
    expect(row.expected_delivery_date).toBe('2017-07-19');
    expect(row.created_at).toBeTruthy();
    expect(typeof row.created_by).toBe('string');

    const detailRes = await request(app.getHttpServer())
      .get(`/purchase-orders/${created.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(detailRes.body.expected_delivery_date).toBe('2017-07-19');
    expect(typeof detailRes.body.created_by).toBe('string');
    const detailItem = detailRes.body.items[0];
    expect(detailItem.product.family).toBe(prod1.category);
    expect(detailItem.lead_time_days).toBe(1);
    expect(detailItem.shelf_life_days).toBe(4);
    expect(detailItem.default_expiry_date).toBe('2017-07-22'); // 2017-07-18 + 4
    expect(detailItem.ordered_quantity).toBe(15);
    expect(detailItem.received_quantity).toBe(6);
    expect(detailItem.remaining_quantity).toBe(9);
    expect(detailRes.body.receipts.length).toBe(1);
    expect(detailRes.body.receipts[0].quantity_received).toBe(6);
    expect(detailRes.body.receipts[0].expiry_date).toBe('2017-07-22');
  });
});
