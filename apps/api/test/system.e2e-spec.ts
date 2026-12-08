import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('System Business Date API (e2e on test DB)', () => {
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

  it('allows any authenticated user to read business-date', async () => {
    for (const token of [adminToken, managerToken, purchasingToken]) {
      const res = await request(app.getHttpServer())
        .get('/system/business-date')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(res.body.business_date).toBe('2017-07-18');
      expect(res.body.min_date).toBe('2016-08-16');
      expect(res.body.max_date).toBe('2017-08-15');
    }
  });

  it('allows admin to update business-date within sales_history range and rejects out-of-range with 400', async () => {
    const okRes = await request(app.getHttpServer())
      .patch('/system/business-date')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ business_date: '2017-07-15' })
      .expect(200);
    expect(okRes.body.business_date).toBe('2017-07-15');

    const getRes = await request(app.getHttpServer())
      .get('/system/business-date')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(getRes.body.business_date).toBe('2017-07-15');

    await request(app.getHttpServer())
      .patch('/system/business-date')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ business_date: '2016-01-01' })
      .expect(400);

    await request(app.getHttpServer())
      .patch('/system/business-date')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ business_date: '2017-09-01' })
      .expect(400);
  });

  it('forbids inventory_manager and purchasing_staff from updating business-date (403)', async () => {
    await request(app.getHttpServer())
      .patch('/system/business-date')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ business_date: '2017-07-15' })
      .expect(403);

    await request(app.getHttpServer())
      .patch('/system/business-date')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ business_date: '2017-07-15' })
      .expect(403);
  });
});
