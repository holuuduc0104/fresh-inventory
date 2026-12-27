import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PurchaseOrderStatus, RecommendationStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Reports & CSV Export (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let managerToken: string;
  let purchasingToken: string;

  async function loginAs(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'Admin@12345' })
      .expect(200);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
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
  });

  it('returns empty reports cleanly and enforces 403 for purchasing_staff', async () => {
    const dpRes = await request(app.getHttpServer())
      .get('/reports/daily-performance')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(dpRes.body.days).toEqual([]);
    expect(dpRes.body.totals.days_count).toBe(0);

    const faRes = await request(app.getHttpServer())
      .get('/reports/forecast-accuracy')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(faRes.body.evaluated_rows).toBe(0);
    expect(faRes.body.closed_days_count).toBe(0);

    const rdRes = await request(app.getHttpServer())
      .get('/reports/recommendation-decisions')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(rdRes.body.total_recommendations).toBe(0);

    for (const ep of [
      '/reports/daily-performance',
      '/reports/daily-performance/export',
      '/reports/forecast-accuracy',
      '/reports/forecast-accuracy/export',
      '/reports/recommendation-decisions',
      '/reports/recommendation-decisions/export',
      '/recommendations/export',
    ]) {
      await request(app.getHttpServer())
        .get(ep)
        .set('Authorization', `Bearer ${purchasingToken}`)
        .expect(403);
    }
  });

  it('matches independent SQL queries for C1 and C2, computes C3, and exports safe UTF-8 BOM CSVs', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' }, take: 2 });
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' }, take: 2 });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });
    const purchasingUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'purchasing@freshinventory.local' },
    });
    const managerUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'manager@freshinventory.local' },
    });

    // Two forecast runs targeting 2017-07-19: latest succeeded run must win for C2
    const oldRun = await prisma.forecastRun.create({
      data: {
        status: 'succeeded',
        triggerType: 'manual',
        modelName: 'lgbm_quantile',
        modelVersion: 'v1',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });
    const latestRun = await prisma.forecastRun.create({
      data: {
        status: 'succeeded',
        triggerType: 'manual',
        modelName: 'lgbm_quantile',
        modelVersion: 'v2',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });

    await prisma.demandForecast.createMany({
      data: [
        // Older run: bad p50=100 (should be ignored for same key)
        {
          runId: oldRun.id,
          storeId: stores[0].id,
          productId: prods[0].id,
          originDate: new Date('2017-07-18T00:00:00.000Z'),
          targetDate: new Date('2017-07-19T00:00:00.000Z'),
          horizonDays: 1,
          p10: 1,
          p50: 100,
          p90: 200,
          modelName: 'lgbm_quantile',
          modelVersion: 'v1',
        },
        // Latest run: p10=8, p50=10, p90=14 (actual=12 -> in range, absErr=2)
        {
          runId: latestRun.id,
          storeId: stores[0].id,
          productId: prods[0].id,
          originDate: new Date('2017-07-18T00:00:00.000Z'),
          targetDate: new Date('2017-07-19T00:00:00.000Z'),
          horizonDays: 1,
          p10: 8,
          p50: 10,
          p90: 14,
          modelName: 'lgbm_quantile',
          modelVersion: 'v2',
        },
        // Latest run: p10=2, p50=4, p90=6 (actual=8 -> out of range, absErr=4)
        {
          runId: latestRun.id,
          storeId: stores[0].id,
          productId: prods[1].id,
          originDate: new Date('2017-07-18T00:00:00.000Z'),
          targetDate: new Date('2017-07-19T00:00:00.000Z'),
          horizonDays: 1,
          p10: 2,
          p50: 4,
          p90: 6,
          modelName: 'lgbm_quantile',
          modelVersion: 'v2',
        },
      ],
    });

    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: stores[0].id,
          productId: prods[0].id,
          saleDate: new Date('2017-07-19T00:00:00.000Z'),
        },
      },
      update: { unitSales: 12 },
      create: {
        storeId: stores[0].id,
        productId: prods[0].id,
        saleDate: new Date('2017-07-19T00:00:00.000Z'),
        unitSales: 12,
      },
    });
    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: stores[0].id,
          productId: prods[1].id,
          saleDate: new Date('2017-07-19T00:00:00.000Z'),
        },
      },
      update: { unitSales: 8 },
      create: {
        storeId: stores[0].id,
        productId: prods[1].id,
        saleDate: new Date('2017-07-19T00:00:00.000Z'),
        unitSales: 8,
      },
    });

    // Closed day rows for 2017-07-19 and advance business_date to 2017-07-19
    await prisma.dailyClosing.createMany({
      data: [
        {
          businessDate: new Date('2017-07-19T00:00:00.000Z'),
          storeId: stores[0].id,
          productId: prods[0].id,
          salesUnits: 12,
          fulfilledUnits: 10,
          lostUnits: 2,
          expiredUnits: 1,
          receivedUnits: 0,
          closingStock: 5,
        },
        {
          businessDate: new Date('2017-07-19T00:00:00.000Z'),
          storeId: stores[0].id,
          productId: prods[1].id,
          salesUnits: 8,
          fulfilledUnits: 8,
          lostUnits: 0,
          expiredUnits: 0,
          receivedUnits: 0,
          closingStock: 4,
        },
      ],
    });
    await prisma.systemSetting.update({
      where: { key: 'business_date' },
      data: { value: '2017-07-19' },
    });

    // Recommendations with special characters for CSV injection & escaping test
    await prisma.replenishmentRecommendation.createMany({
      data: [
        {
          runId: latestRun.id,
          storeId: stores[0].id,
          productId: prods[0].id,
          recommendationDate: new Date('2017-07-18T00:00:00.000Z'),
          recommendedQty: 10,
          finalQty: 14,
          coverDays: 2,
          usableStock: 5,
          orderUpToLevel: 15,
          targetServiceLevel: 0.7,
          riskFlag: 'stockout',
          explanation: 'test',
          status: RecommendationStatus.approved,
          editedBy: managerUser.id,
          editedAt: new Date(),
          decidedBy: managerUser.id,
          decidedAt: new Date(),
          decisionReason: '=SUM(A1), "promo"',
        },
        {
          runId: latestRun.id,
          storeId: stores[0].id,
          productId: prods[1].id,
          recommendationDate: new Date('2017-07-18T00:00:00.000Z'),
          recommendedQty: 6,
          coverDays: 2,
          usableStock: 4,
          orderUpToLevel: 10,
          targetServiceLevel: 0.7,
          riskFlag: 'normal',
          explanation: 'test',
          status: RecommendationStatus.rejected,
          decidedBy: adminUser.id,
          decidedAt: new Date(),
          decisionReason: 'Sufficient stock',
        },
      ],
    });

    // POs created by Admin vs Purchasing Staff (to verify scoped PO CSV export)
    const adminPo = await prisma.purchaseOrder.create({
      data: {
        storeId: stores[0].id,
        createdBy: adminUser.id,
        status: PurchaseOrderStatus.ordered,
        orderDate: new Date('2017-07-19T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-20T00:00:00.000Z'),
        items: { create: [{ productId: prods[0].id, quantity: 10, receivedQuantity: 0 }] },
      },
    });
    const purchasingPo = await prisma.purchaseOrder.create({
      data: {
        storeId: stores[1].id,
        createdBy: purchasingUser.id,
        status: PurchaseOrderStatus.ordered,
        orderDate: new Date('2017-07-19T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-20T00:00:00.000Z'),
        items: { create: [{ productId: prods[1].id, quantity: 8, receivedQuantity: 0 }] },
      },
    });

    // --- Independent SQL cross-check for C1 ---
    const sqlC1 = await prisma.$queryRaw<
      Array<{
        sales: number;
        fulfilled: number;
        lost: number;
        expired: number;
        shortage_cost: number;
        waste_cost: number;
      }>
    >`
      SELECT
        CAST(SUM(dc.sales_units) AS DOUBLE) AS sales,
        CAST(SUM(dc.fulfilled_units) AS DOUBLE) AS fulfilled,
        CAST(SUM(dc.lost_units) AS DOUBLE) AS lost,
        CAST(SUM(dc.expired_units) AS DOUBLE) AS expired,
        CAST(SUM(dc.lost_units * COALESCE(pp_store.shortage_cost, pp_def.shortage_cost)) AS DOUBLE) AS shortage_cost,
        CAST(SUM(dc.expired_units * COALESCE(pp_store.waste_cost, pp_def.waste_cost)) AS DOUBLE) AS waste_cost
      FROM daily_closings dc
      LEFT JOIN product_parameters pp_store
        ON pp_store.product_id = dc.product_id AND pp_store.store_id = dc.store_id
      LEFT JOIN product_parameters pp_def
        ON pp_def.product_id = dc.product_id AND pp_def.store_id IS NULL
      WHERE dc.business_date = '2017-07-19'
    `;
    const dpRes = await request(app.getHttpServer())
      .get('/reports/daily-performance')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(dpRes.body.days.length).toBe(1);
    const day = dpRes.body.days[0];
    expect(day.sales_units).toBeCloseTo(sqlC1[0].sales, 2);
    expect(day.fulfilled_units).toBeCloseTo(sqlC1[0].fulfilled, 2);
    expect(day.lost_units).toBeCloseTo(sqlC1[0].lost, 2);
    expect(day.expired_units).toBeCloseTo(sqlC1[0].expired, 2);
    expect(day.shortage_cost).toBeCloseTo(sqlC1[0].shortage_cost, 2);
    expect(day.waste_cost).toBeCloseTo(sqlC1[0].waste_cost, 2);
    expect(day.daily_cost).toBeCloseTo(sqlC1[0].shortage_cost + sqlC1[0].waste_cost, 2);

    // --- Independent SQL cross-check for C2 ---
    const sqlC2 = await prisma.$queryRaw<
      Array<{ total_actual: number; total_abs_err: number; covered: number; total_rows: number }>
    >`
      SELECT
        CAST(SUM(COALESCE(sh.unit_sales, 0)) AS DOUBLE) AS total_actual,
        CAST(SUM(ABS(COALESCE(sh.unit_sales, 0) - df.p50)) AS DOUBLE) AS total_abs_err,
        CAST(SUM(CASE WHEN COALESCE(sh.unit_sales, 0) BETWEEN df.p10 AND df.p90 THEN 1 ELSE 0 END) AS SIGNED) AS covered,
        COUNT(*) AS total_rows
      FROM (
        SELECT df1.*
        FROM demand_forecasts df1
        INNER JOIN (
          SELECT df2.store_id, df2.product_id, df2.target_date, df2.horizon_days, MAX(df2.run_id) AS max_run_id
          FROM demand_forecasts df2
          INNER JOIN forecast_runs fr ON fr.id = df2.run_id AND fr.status = 'succeeded'
          WHERE df2.target_date = '2017-07-19'
          GROUP BY df2.store_id, df2.product_id, df2.target_date, df2.horizon_days
        ) latest
          ON df1.store_id = latest.store_id
         AND df1.product_id = latest.product_id
         AND df1.target_date = latest.target_date
         AND df1.horizon_days = latest.horizon_days
         AND df1.run_id = latest.max_run_id
      ) df
      LEFT JOIN sales_history sh
        ON sh.store_id = df.store_id AND sh.product_id = df.product_id AND sh.sale_date = df.target_date
    `;
    const faRes = await request(app.getHttpServer())
      .get('/reports/forecast-accuracy')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(faRes.body.evaluated_rows).toBe(Number(sqlC2[0].total_rows));
    expect(faRes.body.overall.wape).toBeCloseTo(
      sqlC2[0].total_abs_err / sqlC2[0].total_actual,
      4,
    );
    expect(faRes.body.overall.coverage).toBeCloseTo(
      Number(sqlC2[0].covered) / Number(sqlC2[0].total_rows),
      4,
    );

    // --- C3 recommendation decisions ---
    const rdRes = await request(app.getHttpServer())
      .get('/reports/recommendation-decisions')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(rdRes.body.total_recommendations).toBe(2);
    expect(rdRes.body.by_status.approved).toBe(1);
    expect(rdRes.body.by_status.rejected).toBe(1);
    expect(rdRes.body.edited_count).toBe(1);
    expect(rdRes.body.acceptance_rate).toBe(0.5);
    expect(rdRes.body.avg_qty_delta).toBe(4);

    // --- CSV exports (BOM, filename, escaping, injection defense, P PO scoping) ---
    const recCsvRes = await request(app.getHttpServer())
      .get('/recommendations/export')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(recCsvRes.headers['content-disposition']).toContain(
      'fresh-inventory_recommendations_2017-07-19.csv',
    );
    expect(recCsvRes.text.startsWith('\uFEFF')).toBe(true);
    expect(recCsvRes.text).toContain('"\'=SUM(A1), ""promo"""');

    const poCsvPurchasing = await request(app.getHttpServer())
      .get('/purchase-orders/export')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(poCsvPurchasing.headers['content-disposition']).toContain(
      'fresh-inventory_purchase-orders_2017-07-19.csv',
    );
    expect(poCsvPurchasing.text).toContain(`PO-${String(purchasingPo.id).padStart(6, '0')}`);
    expect(poCsvPurchasing.text).not.toContain(`PO-${String(adminPo.id).padStart(6, '0')}`);

    const dpCsvRes = await request(app.getHttpServer())
      .get('/reports/daily-performance/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(dpCsvRes.headers['content-disposition']).toContain(
      'fresh-inventory_daily-performance_2017-07-19.csv',
    );
    expect(dpCsvRes.text.startsWith('\uFEFF')).toBe(true);
  });
});
