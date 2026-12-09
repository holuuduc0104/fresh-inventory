import http from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ForecastRunStatus, ForecastTriggerType } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { parseCoverDaysArg, parseSpreadArg, seedDemoStock } from '../prisma/seed-demo-stock.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Dashboard Summary & Demo Stock Seed (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let managerToken: string;
  let purchasingToken: string;
  let stubServer: http.Server;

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
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
            origin_date: string;
            items: Array<{ store_nbr: number; item_nbr: number; usable_stock: number; on_order: number }>;
          };
          const forecasts = payload.items.flatMap((it) =>
            [1, 2, 3, 4, 5, 6, 7].map((h) => ({
              store_nbr: it.store_nbr,
              item_nbr: it.item_nbr,
              horizon: h,
              p10: 5,
              p50: 10,
              p90: 16,
            })),
          );
          const recommendations = payload.items.map((it, idx) => ({
            store_nbr: it.store_nbr,
            item_nbr: it.item_nbr,
            recommended_qty: idx % 3 === 0 ? 12 : 6,
            unrounded_capped_order: 10,
            rounding_excess: 2,
            target_service_level: 0.6,
            expected_cover_demand_mean: 20,
            expected_cover_demand_std: 4,
            usable_stock: it.usable_stock,
            on_order: it.on_order,
            order_up_to_level: 22,
            cover_days: 2,
            coverage_days: 1,
            risk_flag: idx % 3 === 0 ? 'stockout' : idx % 3 === 1 ? 'expiry' : 'normal',
            explanation: 'stub',
          }));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              origin_date: payload.origin_date,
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
    await resetTestOperationalData(prisma);
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => stubServer.close(() => resolve()));
    if (prevMlUrl === undefined) delete process.env.ML_SERVICE_URL;
    else process.env.ML_SERVICE_URL = prevMlUrl;
  });

  it('returns empty summary when no runs exist, reports running_run, and aggregates latest_run + stock for all roles', async () => {
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Seed 3 batches at business_date 2017-07-18: expired (10), expiring soon (15), fresh later (25)
    await prisma.inventoryBatch.createMany({
      data: [
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'DASH-EXP',
          quantityReceived: 10,
          quantityOnHand: 10,
          receivedAt: new Date('2017-07-14T00:00:00.000Z'),
          expiryDate: new Date('2017-07-17T00:00:00.000Z'),
          receivedBy: adminUser.id,
        },
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'DASH-SOON',
          quantityReceived: 15,
          quantityOnHand: 15,
          receivedAt: new Date('2017-07-17T00:00:00.000Z'),
          expiryDate: new Date('2017-07-19T00:00:00.000Z'),
          receivedBy: adminUser.id,
        },
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'DASH-OK',
          quantityReceived: 25,
          quantityOnHand: 25,
          receivedAt: new Date('2017-07-17T00:00:00.000Z'),
          expiryDate: new Date('2017-07-25T00:00:00.000Z'),
          receivedBy: adminUser.id,
        },
      ],
    });

    const emptyRes = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);

    expect(emptyRes.body.business_date).toBe('2017-07-18');
    expect(emptyRes.body.latest_run).toBeNull();
    expect(emptyRes.body.running_run).toBeNull();
    expect(emptyRes.body.recommendations.by_status.pending).toBe(0);
    expect(emptyRes.body.recommendations.units_by_family).toEqual([]);
    expect(emptyRes.body.recommendations.pending_by_risk_flag).toEqual({
      normal: 0,
      stockout: 0,
      overstock: 0,
      expiry: 0,
    });
    expect(emptyRes.body.recommendations.pending_units_by_family).toEqual([]);
    expect(emptyRes.body.recommendations.pending_flagged_by_family).toEqual([]);
    expect(emptyRes.body.stock).toEqual({
      usable_total: 40,
      expiring_soon_total: 15,
      expired_on_shelf_total: 10,
    });
    expect(emptyRes.body.last_closing).toBeNull();
    expect(emptyRes.body.stale_forecast).toBe(true);
    expect(emptyRes.body.open_purchase_orders).toEqual({ count: 0, units_remaining: 0 });

    // Running run is reported
    const runningRow = await prisma.forecastRun.create({
      data: {
        status: ForecastRunStatus.running,
        triggerType: ForecastTriggerType.manual,
        modelName: 'lgbm_quantile',
        modelVersion: 'pending',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });

    const duringRes = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(duringRes.body.running_run).not.toBeNull();
    expect(duringRes.body.running_run.id).toBe(runningRow.id);

    // Clear running row and run a succeeded forecast
    await prisma.forecastRun.delete({ where: { id: runningRow.id } });
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

    const afterRes = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(afterRes.body.running_run).toBeNull();
    expect(afterRes.body.latest_run).not.toBeNull();
    expect(afterRes.body.latest_run.status).toBe('succeeded');
    expect(afterRes.body.latest_run.series_count).toBe(50);
    expect(afterRes.body.recommendations.by_status.pending).toBe(50);
    expect(afterRes.body.recommendations.by_risk_flag.stockout).toBeGreaterThan(0);
    expect(afterRes.body.recommendations.units_by_family.length).toBeGreaterThan(0);
    expect(afterRes.body.recommendations.flagged_by_family.length).toBeGreaterThan(0);
  });

  it('excludes approved and rejected recommendations from pending_* aggregates while keeping zero-pending families', async () => {
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

    const beforeRes = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const initialStockout = beforeRes.body.recommendations.by_risk_flag.stockout as number;
    const initialExpiry = beforeRes.body.recommendations.by_risk_flag.expiry as number;
    expect(beforeRes.body.recommendations.pending_by_risk_flag).toEqual(
      beforeRes.body.recommendations.by_risk_flag,
    );

    const recs = await prisma.replenishmentRecommendation.findMany({
      where: { runId: beforeRes.body.latest_run.id },
      include: { product: { select: { category: true } } },
      orderBy: { id: 'asc' },
    });

    const firstStockout = recs.find((r) => r.riskFlag === 'stockout');
    const firstExpiry = recs.find((r) => r.riskFlag === 'expiry');
    expect(firstStockout).toBeDefined();
    expect(firstExpiry).toBeDefined();

    await request(app.getHttpServer())
      .patch(`/recommendations/${firstStockout!.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/recommendations/${firstExpiry!.id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Too much shelf stock' })
      .expect(200);

    // Pick one family and decide all remaining pending items in it so its pending counts drop to 0
    const targetFamily = recs[0].product.category;
    const remainingInFamily = recs.filter(
      (r) =>
        r.product.category === targetFamily &&
        r.id !== firstStockout!.id &&
        r.id !== firstExpiry!.id,
    );
    for (const rec of remainingInFamily) {
      await request(app.getHttpServer())
        .patch(`/recommendations/${rec.id}/approve`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
    }

    const afterRes = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const recStats = afterRes.body.recommendations;
    // Legacy totals remain unchanged across all statuses
    expect(recStats.by_risk_flag.stockout).toBe(initialStockout);
    expect(recStats.by_risk_flag.expiry).toBe(initialExpiry);

    // Pending aggregates exclude approved & rejected items
    const pendingSum =
      (recStats.pending_by_risk_flag.normal as number) +
      (recStats.pending_by_risk_flag.stockout as number) +
      (recStats.pending_by_risk_flag.overstock as number) +
      (recStats.pending_by_risk_flag.expiry as number);
    expect(pendingSum).toBe(recStats.by_status.pending);
    expect(recStats.pending_by_risk_flag.stockout).toBeLessThan(initialStockout);
    expect(recStats.pending_by_risk_flag.expiry).toBeLessThan(initialExpiry);

    // Fully-decided family still appears in pending_* arrays with 0 units and 0 flags
    const zeroUnitsFamily = (
      recStats.pending_units_by_family as Array<{
        family: string;
        suggested_units: number;
        item_count: number;
      }>
    ).find((f) => f.family === targetFamily);
    expect(zeroUnitsFamily).toEqual({
      family: targetFamily,
      suggested_units: 0,
      item_count: 0,
    });

    const zeroFlagsFamily = (
      recStats.pending_flagged_by_family as Array<{
        family: string;
        stockout: number;
        expiry: number;
        overstock: number;
        normal: number;
      }>
    ).find((f) => f.family === targetFamily);
    expect(zeroFlagsFamily).toEqual({
      family: targetFamily,
      stockout: 0,
      expiry: 0,
      overstock: 0,
      normal: 0,
    });
  });

  it('supports --cover-days N in seedDemoStock and scales initial stock below default lead_time+1', async () => {
    expect(parseCoverDaysArg(['--cover-days', '1'])).toBe(1);
    expect(parseCoverDaysArg(['--cover-days=2.5'])).toBe(2.5);
    expect(parseCoverDaysArg([])).toBeNull();
    expect(() => parseCoverDaysArg(['--cover-days', '0'])).toThrow();

    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });

    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: store.id,
          productId: prod.id,
          saleDate: new Date('2017-07-18T00:00:00.000Z'),
        },
      },
      update: { unitSales: 14 },
      create: {
        storeId: store.id,
        productId: prod.id,
        saleDate: new Date('2017-07-18T00:00:00.000Z'),
        unitSales: 14,
      },
    });

    const defaultSeed = await seedDemoStock({ prisma });
    const oneDaySeed = await seedDemoStock({ coverDays: 1, prisma });

    expect(defaultSeed.createdCount).toBeGreaterThan(0);
    expect(oneDaySeed.createdCount).toBe(defaultSeed.createdCount);
    expect(oneDaySeed.totalUnits).toBeLessThan(defaultSeed.totalUnits);

    expect(parseSpreadArg(['--spread'])).toBe(true);
    expect(parseSpreadArg([])).toBe(false);

    const spreadRun1 = await seedDemoStock({ spread: true, prisma });
    const spreadRun2 = await seedDemoStock({ spread: true, prisma });
    expect(spreadRun1.spread).toBe(true);
    expect(spreadRun1.totalUnits).toBe(spreadRun2.totalUnits);
    expect(spreadRun1.totalUnits).not.toBe(defaultSeed.totalUnits);

    const combinedSpread = await seedDemoStock({ coverDays: 1, spread: true, prisma });
    expect(combinedSpread.totalUnits).toBeLessThan(spreadRun1.totalUnits);
  });
});
