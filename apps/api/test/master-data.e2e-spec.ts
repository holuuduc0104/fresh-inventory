import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Master Data APIs (e2e on test DB)', () => {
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

  afterAll(async () => {
    await resetTestOperationalData(prisma);
    await app.close();
  });

  describe('Stores CRUD & RBAC', () => {
    it('allows any logged-in user to read stores and rejects missing token with 401', async () => {
      await request(app.getHttpServer()).get('/stores/1').expect(401);

      const listRes = await request(app.getHttpServer())
        .get('/stores')
        .set('Authorization', `Bearer ${purchasingToken}`)
        .expect(200);
      expect(listRes.body.length).toBeGreaterThanOrEqual(5);

      const firstId = listRes.body[0].id;
      const oneRes = await request(app.getHttpServer())
        .get(`/stores/${firstId}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(oneRes.body.id).toBe(firstId);

      await request(app.getHttpServer())
        .get('/stores/999999')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('restricts write operations to admin (403 for M/P) and enforces unique code (409)', async () => {
      const payload = { code: 'TEST99', name: 'Store 99', city: 'Quito', store_type: 'A' };

      await request(app.getHttpServer())
        .post('/stores')
        .set('Authorization', `Bearer ${managerToken}`)
        .send(payload)
        .expect(403);

      await request(app.getHttpServer())
        .post('/stores')
        .set('Authorization', `Bearer ${purchasingToken}`)
        .send(payload)
        .expect(403);

      await request(app.getHttpServer())
        .post('/stores')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: '' })
        .expect(400);

      const created = await request(app.getHttpServer())
        .post('/stores')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(payload)
        .expect(201);

      await request(app.getHttpServer())
        .post('/stores')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(payload)
        .expect(409);

      const updated = await request(app.getHttpServer())
        .patch(`/stores/${created.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Store 99 Updated' })
        .expect(200);
      expect(updated.body.name).toBe('Store 99 Updated');

      const deleted = await request(app.getHttpServer())
        .delete(`/stores/${created.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(deleted.body.isActive).toBe(false);

      // Clean up extra test store
      await prisma.store.delete({ where: { id: created.body.id } });
    });
  });

  describe('Products CRUD, pagination & filtering', () => {
    it('supports pagination, q/family filters, default parameters on GET :id, and admin-only writes', async () => {
      const listRes = await request(app.getHttpServer())
        .get('/products?page=1&limit=5')
        .set('Authorization', `Bearer ${purchasingToken}`)
        .expect(200);
      expect(listRes.body).toHaveProperty('items');
      expect(listRes.body).toHaveProperty('total');
      expect(listRes.body.page).toBe(1);
      expect(listRes.body.limit).toBe(5);
      expect(listRes.body.items.length).toBeLessThanOrEqual(5);

      const firstId = listRes.body.items[0].id;
      const detailRes = await request(app.getHttpServer())
        .get(`/products/${firstId}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(detailRes.body.default_parameters).toBeTruthy();

      await request(app.getHttpServer())
        .get('/products/999999')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);

      const newProd = { sku: 'SKU-TEST-01', name: 'DAIRY Test Item', category: 'DAIRY' };
      await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${managerToken}`)
        .send(newProd)
        .expect(403);

      const created = await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(newProd)
        .expect(201);

      await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(newProd)
        .expect(409);

      const searchRes = await request(app.getHttpServer())
        .get('/products?q=SKU-TEST-01&family=DAIRY')
        .set('Authorization', `Bearer ${purchasingToken}`)
        .expect(200);
      expect(searchRes.body.total).toBe(1);

      const deleted = await request(app.getHttpServer())
        .delete(`/products/${created.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(deleted.body.isActive).toBe(false);

      await prisma.product.delete({ where: { id: created.body.id } });
    });
  });

  describe('Product Parameters & getEffectiveParameters', () => {
    it('validates positive numbers, blocks duplicate pairs (409), and resolves store vs default', async () => {
      const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
      const stores = await prisma.store.findMany({ orderBy: { id: 'asc' } });
      const store1 = stores[0];
      const store2 = stores[1];

      // Default resolution for store2 (no store override)
      const effDefault = await request(app.getHttpServer())
        .get(`/product-parameters/effective?product_id=${prod.id}&store_id=${store2.id}`)
        .set('Authorization', `Bearer ${purchasingToken}`)
        .expect(200);
      expect(effDefault.body.source).toBe('default');

      // Duplicate default (store_id = null) returns 409
      await request(app.getHttpServer())
        .post('/product-parameters')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          product_id: prod.id,
          store_id: null,
          lead_time_days: 1,
          shelf_life_days: 4,
          shortage_cost: 2.0,
          waste_cost: 1.5,
          order_multiple: 2,
        })
        .expect(409);

      // Invalid negative values return 400
      await request(app.getHttpServer())
        .post('/product-parameters')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          product_id: prod.id,
          store_id: store1.id,
          lead_time_days: 0,
          shelf_life_days: 4,
          shortage_cost: -1,
          waste_cost: 1.5,
          order_multiple: 2,
        })
        .expect(400);

      // Non-admin cannot create
      await request(app.getHttpServer())
        .post('/product-parameters')
        .set('Authorization', `Bearer ${purchasingToken}`)
        .send({
          product_id: prod.id,
          store_id: store1.id,
          lead_time_days: 2,
          shelf_life_days: 6,
          shortage_cost: 3.5,
          waste_cost: 2.0,
          order_multiple: 4,
        })
        .expect(403);

      // Admin creates store override for store1
      const override = await request(app.getHttpServer())
        .post('/product-parameters')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          product_id: prod.id,
          store_id: store1.id,
          lead_time_days: 2,
          shelf_life_days: 6,
          shortage_cost: 3.5,
          waste_cost: 2.0,
          order_multiple: 4,
        })
        .expect(201);

      // Duplicate store override returns 409
      await request(app.getHttpServer())
        .post('/product-parameters')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          product_id: prod.id,
          store_id: store1.id,
          lead_time_days: 2,
          shelf_life_days: 6,
          shortage_cost: 3.5,
          waste_cost: 2.0,
          order_multiple: 4,
        })
        .expect(409);

      // Effective for store1 returns "store"; store2 still returns "default"
      const effStore = await request(app.getHttpServer())
        .get(`/product-parameters/effective?product_id=${prod.id}&store_id=${store1.id}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(effStore.body.source).toBe('store');
      expect(effStore.body.shelfLifeDays).toBe(6);

      // Patch override
      const patched = await request(app.getHttpServer())
        .patch(`/product-parameters/${override.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ shelf_life_days: 8 })
        .expect(200);
      expect(patched.body.shelfLifeDays).toBe(8);
    });
  });

  describe('Users management & self-protection', () => {
    it('allows admin to create/update/reset password, blocks self-demotion/deactivation (400), and blocks deactivated login (401)', async () => {
      const adminUser = await prisma.user.findUniqueOrThrow({
        where: { email: 'admin@freshinventory.local' },
      });

      // Self-demotion -> 400
      await request(app.getHttpServer())
        .patch(`/users/${adminUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'purchasing_staff' })
        .expect(400);

      // Self-deactivation -> 400
      await request(app.getHttpServer())
        .patch(`/users/${adminUser.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ is_active: false })
        .expect(400);

      // Weak password -> 400
      await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Short Pass',
          email: 'shortpass@freshinventory.local',
          role: 'purchasing_staff',
          password: '123',
        })
        .expect(400);

      // Create user -> 201 without password
      const created = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Temp User',
          email: 'tempuser@freshinventory.local',
          role: 'purchasing_staff',
          password: 'TempPassword123',
        })
        .expect(201);
      expect(created.body.password).toBeUndefined();

      // Login works
      await loginAs('tempuser@freshinventory.local', 'TempPassword123');

      // Reset password
      await request(app.getHttpServer())
        .post(`/users/${created.body.id}/reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ new_password: 'NewPassword456' })
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'tempuser@freshinventory.local', password: 'TempPassword123' })
        .expect(401);

      await loginAs('tempuser@freshinventory.local', 'NewPassword456');

      // Deactivate user -> login fails with 401
      await request(app.getHttpServer())
        .patch(`/users/${created.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ is_active: false })
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'tempuser@freshinventory.local', password: 'NewPassword456' })
        .expect(401);
    });
  });
});
