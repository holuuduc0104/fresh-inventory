import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ForecastRunStatus,
  ForecastTriggerType,
  PurchaseOrderStatus,
} from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { resetDemoDatabase, validateResetDbName } from '../prisma/demo-reset.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Close Day, Daily Closings & Demo Reset (e2e)', () => {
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

  it('closes day with FIFO deduction, lost sales, expiry -> 0 keeping row, mass conservation, and RBAC (M=200, P=403)', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' } });
    const store1 = stores[0];
    const prod1 = prods[0];
    const prod2 = prods[1];
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Purchasing staff gets 403
    await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({})
      .expect(403);

    // Ensure known sales on D = 2017-07-19 for (store1, prod1) and (store1, prod2)
    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: store1.id,
          productId: prod1.id,
          saleDate: new Date('2017-07-19T00:00:00.000Z'),
        },
      },
      update: { unitSales: 12 },
      create: {
        storeId: store1.id,
        productId: prod1.id,
        saleDate: new Date('2017-07-19T00:00:00.000Z'),
        unitSales: 12,
      },
    });
    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: store1.id,
          productId: prod2.id,
          saleDate: new Date('2017-07-19T00:00:00.000Z'),
        },
      },
      update: { unitSales: 15 },
      create: {
        storeId: store1.id,
        productId: prod2.id,
        saleDate: new Date('2017-07-19T00:00:00.000Z'),
        unitSales: 15,
      },
    });

    // prod1: two batches: 8 expiring on 2017-07-19 (D), 10 expiring on 2017-07-22
    // -> sales 12 takes 8 from first batch (0 left) and 4 from second (6 left) -> expired=0
    // Wait: let's make first batch 15 expiring on 2017-07-19, second 10 expiring on 2017-07-22
    // -> sales 12 takes 12 from first batch; remaining 3 on first batch expire at end of D!
    // prod2: 10 units expiring 2017-07-21, sales 15 -> fulfilled=10, lost=5, closing=0
    const b1 = await prisma.inventoryBatch.create({
      data: {
        storeId: store1.id,
        productId: prod1.id,
        batchCode: 'FIFO-EXP-D',
        quantityReceived: 15,
        quantityOnHand: 15,
        receivedAt: new Date('2017-07-17T00:00:00.000Z'),
        expiryDate: new Date('2017-07-19T00:00:00.000Z'),
        receivedBy: adminUser.id,
      },
    });
    const b2 = await prisma.inventoryBatch.create({
      data: {
        storeId: store1.id,
        productId: prod1.id,
        batchCode: 'FIFO-FRESH',
        quantityReceived: 10,
        quantityOnHand: 10,
        receivedAt: new Date('2017-07-18T00:00:00.000Z'),
        expiryDate: new Date('2017-07-22T00:00:00.000Z'),
        receivedBy: adminUser.id,
      },
    });
    const b3 = await prisma.inventoryBatch.create({
      data: {
        storeId: store1.id,
        productId: prod2.id,
        batchCode: 'FIFO-SHORT',
        quantityReceived: 10,
        quantityOnHand: 10,
        receivedAt: new Date('2017-07-18T00:00:00.000Z'),
        expiryDate: new Date('2017-07-21T00:00:00.000Z'),
        receivedBy: adminUser.id,
      },
    });

    const closeRes = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ auto_receive_due: false })
      .expect(200);

    expect(closeRes.body.previous_business_date).toBe('2017-07-18');
    expect(closeRes.body.business_date).toBe('2017-07-19');

    // Verify batch rows preserved and quantities exact
    const b1After = await prisma.inventoryBatch.findUniqueOrThrow({ where: { id: b1.id } });
    const b2After = await prisma.inventoryBatch.findUniqueOrThrow({ where: { id: b2.id } });
    const b3After = await prisma.inventoryBatch.findUniqueOrThrow({ where: { id: b3.id } });
    expect(Number(b1After.quantityOnHand)).toBe(0);
    expect(Number(b2After.quantityOnHand)).toBe(10);
    expect(Number(b3After.quantityOnHand)).toBe(0);

    // Verify daily_closings rows
    const dc1 = await prisma.dailyClosing.findUniqueOrThrow({
      where: {
        businessDate_storeId_productId: {
          businessDate: new Date('2017-07-19T00:00:00.000Z'),
          storeId: store1.id,
          productId: prod1.id,
        },
      },
    });
    expect(Number(dc1.salesUnits)).toBe(12);
    expect(Number(dc1.fulfilledUnits)).toBe(12);
    expect(Number(dc1.lostUnits)).toBe(0);
    expect(Number(dc1.expiredUnits)).toBe(3);
    expect(Number(dc1.closingStock)).toBe(10);

    const dc2 = await prisma.dailyClosing.findUniqueOrThrow({
      where: {
        businessDate_storeId_productId: {
          businessDate: new Date('2017-07-19T00:00:00.000Z'),
          storeId: store1.id,
          productId: prod2.id,
        },
      },
    });
    expect(Number(dc2.salesUnits)).toBe(15);
    expect(Number(dc2.fulfilledUnits)).toBe(10);
    expect(Number(dc2.lostUnits)).toBe(5);
    expect(Number(dc2.expiredUnits)).toBe(0);
    expect(Number(dc2.closingStock)).toBe(0);

    // Business date incremented
    const bdRes = await request(app.getHttpServer())
      .get('/system/business-date')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(bdRes.body.business_date).toBe('2017-07-19');
  });

  it('auto_receive_due receives only due POs and both manual and auto-received batches last exact shelf_life_days', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' } });
    const store1 = stores[0];
    const prod1 = prods[0];
    const prod2 = prods[1];
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Set shelf_life_days = 2 on (store1, prod1) and (store1, prod2)
    await request(app.getHttpServer())
      .post('/product-parameters')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        product_id: prod1.id,
        store_id: store1.id,
        lead_time_days: 1,
        shelf_life_days: 2,
        shortage_cost: 2.0,
        waste_cost: 1.0,
        order_multiple: 1,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/product-parameters')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        product_id: prod2.id,
        store_id: store1.id,
        lead_time_days: 3,
        shelf_life_days: 2,
        shortage_cost: 2.0,
        waste_cost: 1.0,
        order_multiple: 1,
      })
      .expect(201);

    // 1. Manual receipt on T=2017-07-18 for prod1 -> default expiry = 2017-07-20 (sellable 19 & 20 = 2 days)
    const manualRes = await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ store_id: store1.id, product_id: prod1.id, quantity: 10 })
      .expect(201);
    expect(manualRes.body.items[0].expiryDate.slice(0, 10)).toBe('2017-07-20');

    // 2. Due PO for prod1 (expectedDeliveryDate = 2017-07-19 = D1) and future PO for prod2 (2017-07-21)
    const duePo = await prisma.purchaseOrder.create({
      data: {
        storeId: store1.id,
        createdBy: adminUser.id,
        status: PurchaseOrderStatus.ordered,
        orderDate: new Date('2017-07-18T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-19T00:00:00.000Z'),
        items: {
          create: [{ productId: prod1.id, quantity: 5, receivedQuantity: 0 }],
        },
      },
    });
    const futurePo = await prisma.purchaseOrder.create({
      data: {
        storeId: store1.id,
        createdBy: adminUser.id,
        status: PurchaseOrderStatus.ordered,
        orderDate: new Date('2017-07-18T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-21T00:00:00.000Z'),
        items: {
          create: [{ productId: prod2.id, quantity: 7, receivedQuantity: 0 }],
        },
      },
    });

    // Zero out sales on 19 and 20 for prod1 so remaining units expire cleanly after exact shelf_life=2 days
    for (const dStr of ['2017-07-19', '2017-07-20']) {
      await prisma.salesHistory.upsert({
        where: {
          storeId_productId_saleDate: {
            storeId: store1.id,
            productId: prod1.id,
            saleDate: new Date(`${dStr}T00:00:00.000Z`),
          },
        },
        update: { unitSales: 0 },
        create: {
          storeId: store1.id,
          productId: prod1.id,
          saleDate: new Date(`${dStr}T00:00:00.000Z`),
          unitSales: 0,
        },
      });
    }

    // Close day 1 (D=2017-07-19) with auto_receive_due=true
    const day1 = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ auto_receive_due: true })
      .expect(200);
    expect(day1.body.auto_received_pos_count).toBe(1);

    const duePoAfter = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: duePo.id } });
    const futurePoAfter = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: futurePo.id } });
    expect(duePoAfter.status).toBe(PurchaseOrderStatus.received);
    expect(futurePoAfter.status).toBe(PurchaseOrderStatus.ordered);

    // Auto-received batch at D=2017-07-19 with shelf_life=2 has expiryDate = 2017-07-19 + 1 = 2017-07-20
    // (sellable on 19 and 20 = 2 days, then expires at end of 20)
    const autoBatch = await prisma.inventoryBatch.findFirstOrThrow({
      where: { storeId: store1.id, productId: prod1.id, purchaseOrderItemId: { not: null } },
    });
    expect(autoBatch.expiryDate.toISOString().slice(0, 10)).toBe('2017-07-20');

    // Close day 2 (D=2017-07-20): both manual (10, exp 20) and auto-received (5, exp 20) expire at end of 20
    const dcDay2Before = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ auto_receive_due: true })
      .expect(200);
    expect(dcDay2Before.body.business_date).toBe('2017-07-20');

    const dcDay2 = await prisma.dailyClosing.findUniqueOrThrow({
      where: {
        businessDate_storeId_productId: {
          businessDate: new Date('2017-07-20T00:00:00.000Z'),
          storeId: store1.id,
          productId: prod1.id,
        },
      },
    });
    expect(Number(dcDay2.expiredUnits)).toBe(15); // 10 manual + 5 auto-received
    expect(Number(dcDay2.closingStock)).toBe(0);
  });

  it('returns 409 when no sales data exists or when forecast is running, and validates demo:reset guardrails', async () => {
    // 1. No sales data beyond max date
    const range = await prisma.salesHistory.aggregate({ _max: { saleDate: true } });
    const maxDateStr = range._max.saleDate!.toISOString().slice(0, 10);
    await prisma.systemSetting.update({
      where: { key: 'business_date' },
      data: { value: maxDateStr },
    });
    const endRes = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(409);
    expect(String(endRes.body.message)).toContain('No more sales data');

    // Reset business_date back to 2017-07-18
    await prisma.systemSetting.update({
      where: { key: 'business_date' },
      data: { value: '2017-07-18' },
    });

    // 2. Running forecast blocks close-day with 409
    const runRow = await prisma.forecastRun.create({
      data: {
        status: ForecastRunStatus.running,
        triggerType: ForecastTriggerType.manual,
        modelName: 'lgbm_quantile',
        modelVersion: 'pending',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });
    await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(409);
    await prisma.forecastRun.delete({ where: { id: runRow.id } });

    // 3. demo:reset guardrails
    expect(() => validateResetDbName('mysql://root:pass@localhost:3306/prod_db')).toThrow();
    expect(validateResetDbName('mysql://root:pass@localhost:3306/fresh_inventory_test')).toBe(
      'fresh_inventory_test',
    );
    const dryRun = await resetDemoDatabase({
      yes: false,
      databaseUrl: process.env.DATABASE_URL,
      prisma,
    });
    expect(dryRun.executed).toBe(false);
    const bdAfterDry = await prisma.systemSetting.findUniqueOrThrow({
      where: { key: 'business_date' },
    });
    expect(bdAfterDry.value).toBe('2017-07-18');

    const executedReset = await resetDemoDatabase({
      yes: true,
      databaseUrl: process.env.DATABASE_URL,
      prisma,
    });
    expect(executedReset.executed).toBe(true);
    expect(executedReset.businessDate).toBe('2017-07-18');
    expect(await prisma.dailyClosing.count()).toBe(0);
  });

  it('returns 409 in under 2s on concurrent close-day and succeeds after lock release', async () => {
    const store1 = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod1 = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });

    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: store1.id,
          productId: prod1.id,
          saleDate: new Date('2017-07-19T00:00:00.000Z'),
        },
      },
      update: { unitSales: 0 },
      create: {
        storeId: store1.id,
        productId: prod1.id,
        saleDate: new Date('2017-07-19T00:00:00.000Z'),
        unitSales: 0,
      },
    });

    let releaseLock!: () => void;
    const lockReleased = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let signalLocked!: () => void;
    const lockAcquired = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });

    const lockHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT value FROM system_settings WHERE \`key\` = 'business_date' FOR UPDATE
      `;
      signalLocked();
      await lockReleased;
    });

    await lockAcquired;
    const startMs = Date.now();
    const concurrentRes = await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(409);
    const elapsedMs = Date.now() - startMs;
    console.info('concurrent close-day 409 elapsedMs:', elapsedMs);

    expect(concurrentRes.body.message).toBe('Another close-day is already in progress.');
    expect(elapsedMs).toBeLessThan(2000);

    releaseLock();
    await lockHolder;

    await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(200);

    const bdAfterClose = await prisma.systemSetting.findUniqueOrThrow({
      where: { key: 'business_date' },
    });
    expect(bdAfterClose.value).toBe('2017-07-19');
  });

  it('reports GET /daily-closings, GET /daily-closings/summary, and new GET /dashboard/summary fields accurately', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' } });
    const store1 = stores[0];
    const prod1 = prods[0];
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Open PO (qty=20, received=5 -> remaining=15)
    await prisma.purchaseOrder.create({
      data: {
        storeId: store1.id,
        createdBy: adminUser.id,
        status: PurchaseOrderStatus.partially_received,
        orderDate: new Date('2017-07-18T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-20T00:00:00.000Z'),
        items: { create: [{ productId: prod1.id, quantity: 20, receivedQuantity: 5 }] },
      },
    });

    // Batch expiring 2017-07-19 (10 units) + sales 6 on 2017-07-19 -> fulfilled 6, expired 4
    await prisma.salesHistory.upsert({
      where: {
        storeId_productId_saleDate: {
          storeId: store1.id,
          productId: prod1.id,
          saleDate: new Date('2017-07-19T00:00:00.000Z'),
        },
      },
      update: { unitSales: 6 },
      create: {
        storeId: store1.id,
        productId: prod1.id,
        saleDate: new Date('2017-07-19T00:00:00.000Z'),
        unitSales: 6,
      },
    });
    await prisma.inventoryBatch.create({
      data: {
        storeId: store1.id,
        productId: prod1.id,
        batchCode: 'REP-EXP-1',
        quantityReceived: 10,
        quantityOnHand: 10,
        receivedAt: new Date('2017-07-17T00:00:00.000Z'),
        expiryDate: new Date('2017-07-19T00:00:00.000Z'),
        receivedBy: adminUser.id,
      },
    });

    await request(app.getHttpServer())
      .post('/system/close-day')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(200);

    // GET /daily-closings (P allowed)
    const listRes = await request(app.getHttpServer())
      .get(`/daily-closings?store_id=${store1.id}&family=${encodeURIComponent(prod1.category)}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(listRes.body.total).toBe(1);
    expect(Number(listRes.body.items[0].expiredUnits)).toBe(4);

    // GET /daily-closings/summary
    const sumRes = await request(app.getHttpServer())
      .get(`/daily-closings/summary?store_id=${store1.id}&family=${encodeURIComponent(prod1.category)}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(sumRes.body.totals.sales_units).toBe(6);
    expect(sumRes.body.totals.fulfilled_units).toBe(6);
    expect(sumRes.body.totals.expired_units).toBe(4);
    expect(sumRes.body.totals.fill_rate).toBe(1);
    expect(sumRes.body.totals.waste_rate).toBe(0.4); // 4 / 10 opening

    // GET /dashboard/summary matches DB
    const dashRes = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(dashRes.body.stale_forecast).toBe(true);
    expect(dashRes.body.open_purchase_orders).toEqual({ count: 1, units_remaining: 15 });
    expect(dashRes.body.last_closing.business_date).toBe('2017-07-19');
    expect(dashRes.body.last_closing.expired_units).toBe(4);
  });
});
