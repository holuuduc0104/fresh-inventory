import http from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  ForecastScheduler,
  SCHEDULED_FORECAST_JOB_NAME,
} from '../src/modules/forecasts/forecast.scheduler.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

describe('Recommendations Workflow & Scheduled Cron (e2e with ML stub)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let managerToken: string;
  let purchasingToken: string;
  let stubServer: http.Server;

  const prevMlUrl = process.env.ML_SERVICE_URL;
  const prevCronEnabled = process.env.FORECAST_CRON_ENABLED;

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
          const recommendations = payload.items.map((it) => ({
            store_nbr: it.store_nbr,
            item_nbr: it.item_nbr,
            recommended_qty: 12,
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
            risk_flag: 'normal',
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
    process.env.FORECAST_CRON_ENABLED = 'false';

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
    if (prevCronEnabled === undefined) delete process.env.FORECAST_CRON_ENABLED;
    else process.env.FORECAST_CRON_ENABLED = prevCronEnabled;
  });

  it('supports edit (preserves recommendedQty & stays pending), approve, reject, validation 400, status 409, superseded 409, and RBAC 403', async () => {
    // Run forecast 1
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const list1 = await request(app.getHttpServer())
      .get('/recommendations?limit=5')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const rec1Id = list1.body.items[0].id as number;
    const rec2Id = list1.body.items[1].id as number;
    const rec3Id = list1.body.items[2].id as number;

    // purchasing_staff forbidden (403)
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/approve`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/reject`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ reason: 'Not allowed' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/edit`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ quantity: 6, reason: 'Not allowed' })
      .expect(403);

    // Missing reason / invalid quantity -> 400
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '   ' })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/edit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ quantity: -5, reason: 'Bad qty' })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/edit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ quantity: 18, reason: '' })
      .expect(400);

    // Edit rec1 -> stays pending, preserves recommendedQty=12, sets finalQty=18
    const editRes = await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/edit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ quantity: 18, reason: 'Promo event expected' })
      .expect(200);
    expect(editRes.body.status).toBe('pending');
    expect(Number(editRes.body.recommendedQty)).toBe(12);
    expect(Number(editRes.body.finalQty)).toBe(18);
    expect(editRes.body.decisionReason).toBe('Promo event expected');
    expect(editRes.body.editedBy).not.toBeNull();

    // Approve edited rec1 -> keeps finalQty=18, status=approved
    const approveRes = await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(approveRes.body.status).toBe('approved');
    expect(Number(approveRes.body.finalQty)).toBe(18);
    expect(approveRes.body.decidedBy).not.toBeNull();

    // Already approved -> 409 on approve / edit / reject
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
    await request(app.getHttpServer())
      .patch(`/recommendations/${rec1Id}/edit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ quantity: 24, reason: 'Too late' })
      .expect(409);

    // Reject rec2 -> status=rejected; further edit -> 409
    const rejectRes = await request(app.getHttpServer())
      .patch(`/recommendations/${rec2Id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Shelf space full' })
      .expect(200);
    expect(rejectRes.body.status).toBe('rejected');
    expect(rejectRes.body.decisionReason).toBe('Shelf space full');

    await request(app.getHttpServer())
      .patch(`/recommendations/${rec2Id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);

    // Run forecast 2 -> rec3 from run 1 is now superseded -> approve returns 409 "run superseded"
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const supRes = await request(app.getHttpServer())
      .patch(`/recommendations/${rec3Id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
    expect(String(supRes.body.message).toLowerCase()).toContain('run superseded');
  });

  it('supports POST /recommendations/bulk-approve, RBAC 403, mixed skipped reasons, and GET filters/sort/coverDemand', async () => {
    // Run forecast 1 (superseded)
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const run1List = await request(app.getHttpServer())
      .get('/recommendations?limit=5')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const supersededId = run1List.body.items[0].id as number;

    // Run forecast 2 (latest)
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    const run2List = await request(app.getHttpServer())
      .get('/recommendations?limit=25&sort_by=product&sort_dir=asc')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    expect(run2List.body.items.length).toBeGreaterThanOrEqual(5);
    expect(run2List.body.items[0].coverDemandP10).toBe(10);
    expect(run2List.body.items[0].coverDemandP50).toBe(20);
    expect(run2List.body.items[0].coverDemandP90).toBe(32);

    const firstSku = String(run2List.body.items[0].product.sku);
    const searchRes = await request(app.getHttpServer())
      .get(`/recommendations?q=${encodeURIComponent(firstSku)}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(searchRes.body.items.length).toBeGreaterThan(0);
    expect(
      searchRes.body.items.every((item: { product: { sku: string } }) =>
        item.product.sku.includes(firstSku),
      ),
    ).toBe(true);

    const recApprovedId = run2List.body.items[0].id as number;
    const recRejectedId = run2List.body.items[1].id as number;
    const pendingIds = run2List.body.items
      .slice(2, 22)
      .map((item: { id: number }) => item.id);

    // Pre-approve and pre-reject two rows
    await request(app.getHttpServer())
      .patch(`/recommendations/${recApprovedId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/recommendations/${recRejectedId}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Already handled' })
      .expect(200);

    // purchasing_staff gets 403 on bulk-approve
    await request(app.getHttpServer())
      .post('/recommendations/bulk-approve')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .send({ ids: pendingIds })
      .expect(403);

    // Empty ids -> 400; >200 ids -> 400
    await request(app.getHttpServer())
      .post('/recommendations/bulk-approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ids: [] })
      .expect(400);
    await request(app.getHttpServer())
      .post('/recommendations/bulk-approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ids: Array.from({ length: 201 }, (_, i) => i + 1) })
      .expect(400);

    // Mixed batch: 20 pending + 1 already approved + 1 rejected + 1 superseded + 1 missing
    const bulkRes = await request(app.getHttpServer())
      .post('/recommendations/bulk-approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        ids: [...pendingIds, recApprovedId, recRejectedId, supersededId, 9999999],
      })
      .expect(200);

    expect(bulkRes.body.approved).toEqual(pendingIds);
    expect(bulkRes.body.skipped).toEqual([
      { id: recApprovedId, reason: 'Already approved' },
      { id: recRejectedId, reason: 'Already rejected' },
      { id: supersededId, reason: 'Run superseded' },
      { id: 9999999, reason: 'Not found' },
    ]);
  });

  it('disables cron by default and runs scheduled forecast when handler is invoked directly', async () => {
    const schedulerRegistry = app.get(SchedulerRegistry);
    expect(schedulerRegistry.doesExist('cron', SCHEDULED_FORECAST_JOB_NAME)).toBe(false);

    const forecastScheduler = app.get(ForecastScheduler);
    const res = await forecastScheduler.handleScheduledForecast();
    expect(res).toBeDefined();
    if (!res) {
      throw new Error('Expected scheduled forecast result');
    }
    expect(res.run.status).toBe('succeeded');
    expect(res.run.triggerType).toBe('scheduled');
    expect(res.run.triggeredBy).toBeNull();
  });
});
