import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

function utcDateStr(offsetDays: number): string {
  const base = new Date('2017-07-18T00:00:00.000Z');
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toISOString().slice(0, 10);
}

describe('Goods Receipts & Inventory APIs (e2e on test DB)', () => {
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

  it('allows purchasing_staff to receive batch, auto-calculates expiry from default & store override, and updates stock', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const store1 = stores[0];
    const store2 = stores[1];

    const todayStr = utcDateStr(0);

    // 1. Auto-calc expiry using default shelf_life_days on store2
    const res1 = await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store2.id,
        product_id: prod.id,
        quantity: 20,
        received_date: todayStr,
      })
      .expect(201);

    expect(res1.body.count).toBe(1);
    expect(res1.body.items[0].expiry_source).toBe('default_shelf_life');
    expect(res1.body.items[0].parameter_source).toBe('default');

    // 2. Create store override with shelf_life_days = 10 on store1 and receive without expiry_date
    await request(app.getHttpServer())
      .post('/product-parameters')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        product_id: prod.id,
        store_id: store1.id,
        lead_time_days: 1,
        shelf_life_days: 10,
        shortage_cost: 2.5,
        waste_cost: 1.5,
        order_multiple: 5,
      })
      .expect(201);

    const res2 = await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store1.id,
        product_id: prod.id,
        quantity: 15,
        received_date: todayStr,
      })
      .expect(201);

    expect(res2.body.items[0].expiry_source).toBe('default_shelf_life');
    expect(res2.body.items[0].parameter_source).toBe('store');
    expect(res2.body.items[0].expiryDate.slice(0, 10)).toBe(utcDateStr(10));

    // Check stock increased on store1
    const stockRes = await request(app.getHttpServer())
      .get(`/inventory/stock?store_id=${store1.id}&product_id=${prod.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(stockRes.body.items.length).toBe(1);
    expect(stockRes.body.items[0].usable_quantity).toBe(15);
  });

  it('rejects inventory_manager on POST /goods-receipts with 403 and rejects expiry_date <= received_date with 400', async () => {
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const todayStr = utcDateStr(0);

    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        store_id: store.id,
        product_id: prod.id,
        quantity: 10,
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        store_id: store.id,
        product_id: prod.id,
        quantity: 10,
        received_date: todayStr,
        expiry_date: todayStr,
      })
      .expect(400);
  });

  it('rolls back entire multi-line goods receipt transaction if one item fails', async () => {
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const todayStr = utcDateStr(0);

    await request(app.getHttpServer())
      .post('/goods-receipts')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({
        items: [
          {
            store_id: store.id,
            product_id: prod.id,
            quantity: 12,
            received_date: todayStr,
            expiry_date: utcDateStr(5),
          },
          {
            store_id: store.id,
            product_id: prod.id,
            quantity: 8,
            received_date: todayStr,
            expiry_date: utcDateStr(-1), // Invalid: expiry <= received
          },
        ],
      })
      .expect(400);

    const batchesCount = await prisma.inventoryBatch.count();
    expect(batchesCount).toBe(0);
  });

  it('filters expiring_within_days and separates expired_on_shelf from usable_quantity in stock', async () => {
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Insert 3 batches directly:
    // 1) Expired yesterday (5 units) -> expired_on_shelf_quantity = 5
    // 2) Expiring in 1 day (10 units) -> usable & expiring_soon
    // 3) Expiring in 5 days (20 units) -> usable only
    await prisma.inventoryBatch.createMany({
      data: [
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'TEST-EXP-1',
          quantityReceived: 5,
          quantityOnHand: 5,
          receivedAt: new Date(`${utcDateStr(-5)}T00:00:00.000Z`),
          expiryDate: new Date(`${utcDateStr(-1)}T00:00:00.000Z`),
          receivedBy: adminUser.id,
        },
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'TEST-SOON-1',
          quantityReceived: 10,
          quantityOnHand: 10,
          receivedAt: new Date(`${utcDateStr(-2)}T00:00:00.000Z`),
          expiryDate: new Date(`${utcDateStr(1)}T00:00:00.000Z`),
          receivedBy: adminUser.id,
        },
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'TEST-FRESH-1',
          quantityReceived: 20,
          quantityOnHand: 20,
          receivedAt: new Date(`${utcDateStr(0)}T00:00:00.000Z`),
          expiryDate: new Date(`${utcDateStr(5)}T00:00:00.000Z`),
          receivedBy: adminUser.id,
        },
      ],
    });

    const expRes = await request(app.getHttpServer())
      .get(`/inventory/batches?store_id=${store.id}&expiring_within_days=2`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(expRes.body.total).toBe(1);
    expect(expRes.body.items[0].batchCode).toBe('TEST-SOON-1');

    const stockRes = await request(app.getHttpServer())
      .get(`/inventory/stock?store_id=${store.id}&product_id=${prod.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(stockRes.body.items.length).toBe(1);
    const s = stockRes.body.items[0];
    expect(s.usable_quantity).toBe(30); // 10 + 20 (expired 5 excluded)
    expect(s.expiring_soon_quantity).toBe(10); // within 2 days
    expect(s.expired_on_shelf_quantity).toBe(5); // expired yesterday
  });

  it('returns batch source (PO number, Demo stock, Manual) and filters stock by family and q', async () => {
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' }, take: 2 });
    const prod1 = prods[0];
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Demo batch
    await prisma.inventoryBatch.create({
      data: {
        storeId: store.id,
        productId: prod1.id,
        batchCode: 'DEMO-TEST-1',
        quantityReceived: 10,
        quantityOnHand: 10,
        receivedAt: new Date(`${utcDateStr(0)}T00:00:00.000Z`),
        expiryDate: new Date(`${utcDateStr(5)}T00:00:00.000Z`),
        receivedBy: adminUser.id,
      },
    });

    // Manual batch
    await prisma.inventoryBatch.create({
      data: {
        storeId: store.id,
        productId: prod1.id,
        batchCode: 'MANUAL-TEST-1',
        quantityReceived: 8,
        quantityOnHand: 8,
        receivedAt: new Date(`${utcDateStr(0)}T00:00:00.000Z`),
        expiryDate: new Date(`${utcDateStr(6)}T00:00:00.000Z`),
        receivedBy: adminUser.id,
      },
    });

    // PO-linked batch
    const po = await prisma.purchaseOrder.create({
      data: {
        storeId: store.id,
        createdBy: adminUser.id,
        status: 'received',
        orderDate: new Date(`${utcDateStr(0)}T00:00:00.000Z`),
        expectedDeliveryDate: new Date(`${utcDateStr(1)}T00:00:00.000Z`),
        items: {
          create: [{ productId: prod1.id, quantity: 5, receivedQuantity: 5 }],
        },
      },
      include: { items: true },
    });
    const expectedPoCode = `PO-${String(po.id).padStart(6, '0')}`;
    await prisma.inventoryBatch.create({
      data: {
        storeId: store.id,
        productId: prod1.id,
        batchCode: 'PO-TEST-1',
        quantityReceived: 5,
        quantityOnHand: 5,
        receivedAt: new Date(`${utcDateStr(0)}T00:00:00.000Z`),
        expiryDate: new Date(`${utcDateStr(7)}T00:00:00.000Z`),
        purchaseOrderItemId: po.items[0].id,
        receivedBy: adminUser.id,
      },
    });

    const batchesRes = await request(app.getHttpServer())
      .get(`/inventory/batches?store_id=${store.id}&product_id=${prod1.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const byCode = new Map(
      batchesRes.body.items.map((b: { batchCode: string; source: string; po_number: string | null }) => [
        b.batchCode,
        b,
      ]),
    );
    expect((byCode.get('DEMO-TEST-1') as { source: string }).source).toBe('Demo stock');
    expect((byCode.get('MANUAL-TEST-1') as { source: string }).source).toBe('Manual');
    expect((byCode.get('PO-TEST-1') as { source: string }).source).toBe(expectedPoCode);
    expect((byCode.get('PO-TEST-1') as { po_number: string }).po_number).toBe(expectedPoCode);

    // Filter GET /inventory/stock by family and q
    const stockFiltered = await request(app.getHttpServer())
      .get(`/inventory/stock?family=${encodeURIComponent(prod1.category)}&q=${encodeURIComponent(prod1.sku)}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(stockFiltered.body.total).toBe(1);
    expect(stockFiltered.body.items[0].usable_quantity).toBe(23);
    expect(stockFiltered.body.items[0].store.city).toBeTruthy();

    const stockEmpty = await request(app.getHttpServer())
      .get('/inventory/stock?q=NON_EXISTENT_SKU_999')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(stockEmpty.body.total).toBe(0);
  });
});
