import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PurchaseOrderStatus, RecommendationStatus, UserRole } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Admin Master Data Guardrails & RBAC (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let managerToken: string;
  let purchasingToken: string;

  async function loginAs(email: string, password = 'Admin@12345'): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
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

  it('rejects inventory_manager and purchasing_staff with 403 on admin endpoints', async () => {
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const param = await prisma.productParameter.findFirstOrThrow({ where: { productId: prod.id } });

    for (const token of [managerToken, purchasingToken]) {
      await request(app.getHttpServer())
        .get('/users')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/products/${prod.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ is_active: false })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/stores/${store.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Unauthorized Rename' })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/product-parameters/${param.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ lead_time_days: 2 })
        .expect(403);
    }
  });

  it('blocks product deactivation when open POs or pending recommendations exist (409) and validates parameters', async () => {
    const prods = await prisma.product.findMany({ orderBy: { id: 'asc' }, take: 3 });
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // Prod 0 has open PO
    await prisma.purchaseOrder.create({
      data: {
        storeId: store.id,
        createdBy: adminUser.id,
        status: PurchaseOrderStatus.ordered,
        orderDate: new Date('2017-07-18T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-19T00:00:00.000Z'),
        items: { create: [{ productId: prods[0].id, quantity: 10, receivedQuantity: 0 }] },
      },
    });
    const poBlockRes = await request(app.getHttpServer())
      .patch(`/products/${prods[0].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false })
      .expect(409);
    expect(String(poBlockRes.body.message)).toContain('open purchase order');

    // Prod 1 has pending recommendation
    const run = await prisma.forecastRun.create({
      data: {
        status: 'succeeded',
        triggerType: 'manual',
        modelName: 'lgbm_quantile',
        modelVersion: 'test-v1',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });
    await prisma.replenishmentRecommendation.create({
      data: {
        runId: run.id,
        storeId: store.id,
        productId: prods[1].id,
        recommendationDate: new Date('2017-07-18T00:00:00.000Z'),
        recommendedQty: 6,
        coverDays: 2,
        usableStock: 0,
        orderUpToLevel: 6,
        targetServiceLevel: 0.7,
        riskFlag: 'stockout',
        explanation: 'test',
        status: RecommendationStatus.pending,
      },
    });
    const recBlockRes = await request(app.getHttpServer())
      .patch(`/products/${prods[1].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false })
      .expect(409);
    expect(String(recBlockRes.body.message)).toContain('pending recommendation');

    // Prod 2 is clean -> deactivate and reactivate
    await request(app.getHttpServer())
      .patch(`/products/${prods[2].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/products/${prods[2].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: true })
      .expect(200);

    // Invalid parameter values -> 400
    const param = await prisma.productParameter.findFirstOrThrow({
      where: { productId: prods[2].id, storeId: null },
    });
    await request(app.getHttpServer())
      .patch(`/product-parameters/${param.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ lead_time_days: 0 })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/product-parameters/${param.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ shortage_cost: 0 })
      .expect(400);
    await request(app.getHttpServer())
      .delete(`/product-parameters/${param.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('supports store rename, include_inactive filter, and blocks deactivating a store with open POs', async () => {
    const stores = await prisma.store.findMany({ orderBy: { id: 'asc' }, take: 2 });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    await prisma.purchaseOrder.create({
      data: {
        storeId: stores[0].id,
        createdBy: adminUser.id,
        status: PurchaseOrderStatus.partially_received,
        orderDate: new Date('2017-07-18T00:00:00.000Z'),
        expectedDeliveryDate: new Date('2017-07-19T00:00:00.000Z'),
        items: { create: [{ productId: prod.id, quantity: 10, receivedQuantity: 4 }] },
      },
    });

    const storeBlockRes = await request(app.getHttpServer())
      .patch(`/stores/${stores[0].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false })
      .expect(409);
    expect(String(storeBlockRes.body.message)).toContain('open purchase order');

    const origName = stores[1].name;
    await request(app.getHttpServer())
      .patch(`/stores/${stores[1].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Store Temp Rename', is_active: false })
      .expect(200);

    const activeOnly = await request(app.getHttpServer())
      .get('/stores')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(activeOnly.body.some((s: { id: number }) => s.id === stores[1].id)).toBe(false);

    const withInactive = await request(app.getHttpServer())
      .get('/stores?include_inactive=true')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const matched = withInactive.body.find((s: { id: number }) => s.id === stores[1].id);
    expect(matched.isActive).toBe(false);
    expect(matched.name).toBe('Store Temp Rename');

    // Restore store
    await request(app.getHttpServer())
      .patch(`/stores/${stores[1].id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: origName, is_active: true })
      .expect(200);
  });

  it('enforces 10-char passwords, last-active-admin protection, and immediate 401 on locked user token', async () => {
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // 9-char password rejected
    await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Short Pass User',
        email: 'shortpass@freshinventory.local',
        role: UserRole.purchasing_staff,
        password: 'Short1234',
      })
      .expect(400);

    // Create second admin user with 10+ char password
    const createdAdmin = await request(app.getHttpServer())
      .post('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Second Admin',
        email: 'secondadmin@freshinventory.local',
        role: UserRole.admin,
        password: 'StrongPass1234',
      })
      .expect(201);
    expect(createdAdmin.body.password).toBeUndefined();

    // 9-char reset password rejected
    await request(app.getHttpServer())
      .post(`/users/${createdAdmin.body.id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ new_password: 'Short1234' })
      .expect(400);

    const secondToken = await loginAs('secondadmin@freshinventory.local', 'StrongPass1234');

    // Demote/lock original admin while second admin is active -> 200
    await request(app.getHttpServer())
      .patch(`/users/${adminUser.id}`)
      .set('Authorization', `Bearer ${secondToken}`)
      .send({ is_active: false })
      .expect(200);

    // Original admin's existing JWT is rejected immediately on next request -> 401
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(401);

    // Last active admin cannot be demoted or locked (even by self -> 400; or if another admin tries -> 409)
    await request(app.getHttpServer())
      .patch(`/users/${createdAdmin.body.id}`)
      .set('Authorization', `Bearer ${secondToken}`)
      .send({ is_active: false })
      .expect(400);

    // Reactivate original admin, then verify second admin can be locked and cleaned up
    await request(app.getHttpServer())
      .patch(`/users/${adminUser.id}`)
      .set('Authorization', `Bearer ${secondToken}`)
      .send({ is_active: true })
      .expect(200);

    await prisma.user.delete({ where: { id: createdAdmin.body.id } });
  });
});
