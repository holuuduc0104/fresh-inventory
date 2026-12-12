import http from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ForecastRunStatus, ForecastTriggerType } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetTestOperationalData } from './helpers/db-cleanup.js';

type StubMode = 'ok' | 'error' | 'delay' | 'bad-data';

describe('Forecast Runs & Read APIs (e2e with ML stub)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let managerToken: string;
  let purchasingToken: string;

  let stubServer: http.Server;
  let stubMode: StubMode = 'ok';
  let stubDelayMs = 600;
  /** How many upcoming POST /forecast/run requests the stub drops by destroying the socket. */
  let dropForecastRequests = 0;
  let forecastHits = 0;
  let lastMlPayload: {
    origin_date: string;
    items: Array<{
      store_nbr: number;
      item_nbr: number;
      usable_stock: number;
      on_order: number;
      params: {
        lead_time_days: number;
        shelf_life_days: number;
        shortage_cost: number;
        waste_cost: number;
        order_multiple: number;
      };
    }>;
  } | null = null;

  const prevMlUrl = process.env.ML_SERVICE_URL;
  const prevMlTimeout = process.env.ML_TIMEOUT_MS;
  const prevRetryDelays = process.env.ML_RETRY_DELAYS_MS;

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
        forecastHits += 1;
        if (dropForecastRequests > 0) {
          dropForecastRequests -= 1;
          req.socket.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          // Kept per request: a delayed response can fire after afterEach cleared lastMlPayload.
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as NonNullable<typeof lastMlPayload>;
          lastMlPayload = payload;

          const respond = () => {
            if (stubMode === 'error') {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ detail: 'Simulated ML failure' }));
              return;
            }
            const items = payload.items;
            const forecasts: Array<Record<string, unknown>> = [];
            const recommendations: Array<Record<string, unknown>> = [];

            for (let idx = 0; idx < items.length; idx += 1) {
              const it = items[idx];
              for (let h = 1; h <= 7; h += 1) {
                forecasts.push({
                  store_nbr: it.store_nbr,
                  item_nbr: it.item_nbr,
                  horizon: h,
                  p10: 5,
                  // 'bad-data' makes the DB insert fail after ML succeeded.
                  p50: stubMode === 'bad-data' ? null : 10,
                  p90: 16,
                });
              }
              const riskFlag = idx % 2 === 0 ? 'stockout' : 'normal';
              recommendations.push({
                store_nbr: it.store_nbr,
                item_nbr: it.item_nbr,
                recommended_qty: 12,
                unrounded_capped_order: 10.5,
                rounding_excess: 1.5,
                target_service_level: 0.59,
                expected_cover_demand_mean: 20,
                expected_cover_demand_std: 4,
                usable_stock: it.usable_stock,
                on_order: it.on_order,
                order_up_to_level: 22.5,
                cover_days: it.params.lead_time_days + 1,
                coverage_days: 1.0,
                risk_flag: riskFlag,
                explanation: 'stub',
              });
            }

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
          };

          if (stubMode === 'delay') {
            setTimeout(respond, stubDelayMs);
          } else {
            respond();
          }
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
    process.env.ML_TIMEOUT_MS = '5000';
    process.env.ML_RETRY_DELAYS_MS = '20,40';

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
    stubMode = 'ok';
    dropForecastRequests = 0;
    forecastHits = 0;
    process.env.ML_TIMEOUT_MS = '5000';
    lastMlPayload = null;
    await resetTestOperationalData(prisma);
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => stubServer.close(() => resolve()));
    if (prevMlUrl === undefined) delete process.env.ML_SERVICE_URL;
    else process.env.ML_SERVICE_URL = prevMlUrl;
    if (prevMlTimeout === undefined) delete process.env.ML_TIMEOUT_MS;
    else process.env.ML_TIMEOUT_MS = prevMlTimeout;
    if (prevRetryDelays === undefined) delete process.env.ML_RETRY_DELAYS_MS;
    else process.env.ML_RETRY_DELAYS_MS = prevRetryDelays;
  });

  it('runs forecast successfully, passes only unexpired stock to ML, writes forecasts + recommendations with readable explanation, and supports GET filters', async () => {
    const store = await prisma.store.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const prod = await prisma.product.findFirstOrThrow({ orderBy: { id: 'asc' } });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@freshinventory.local' },
    });

    // 1 expired batch (2017-07-17) + 1 unexpired batch (2017-07-20) at business_date 2017-07-18
    await prisma.inventoryBatch.createMany({
      data: [
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'STUB-EXP-1',
          quantityReceived: 50,
          quantityOnHand: 50,
          receivedAt: new Date('2017-07-14T00:00:00.000Z'),
          expiryDate: new Date('2017-07-17T00:00:00.000Z'),
          receivedBy: adminUser.id,
        },
        {
          storeId: store.id,
          productId: prod.id,
          batchCode: 'STUB-OK-1',
          quantityReceived: 18,
          quantityOnHand: 18,
          receivedAt: new Date('2017-07-17T00:00:00.000Z'),
          expiryDate: new Date('2017-07-20T00:00:00.000Z'),
          receivedBy: adminUser.id,
        },
      ],
    });

    const runRes = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);

    expect(runRes.body.run.status).toBe('succeeded');
    expect(runRes.body.forecasts_count).toBe(50 * 7);
    expect(runRes.body.recommendations_count).toBe(50);

    // Verify expired batch excluded from usable_stock sent to ML
    const matchedMlItem = lastMlPayload?.items.find(
      (i) => i.store_nbr === Number(store.code) && i.item_nbr === Number(prod.sku),
    );
    expect(matchedMlItem).toBeDefined();
    expect(matchedMlItem!.usable_stock).toBe(18);
    expect(matchedMlItem!.on_order).toBe(0);

    // Read GET /forecast-runs & GET /forecast-runs/:id
    const runsList = await request(app.getHttpServer())
      .get('/forecast-runs')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(runsList.body.total).toBe(1);

    await request(app.getHttpServer())
      .get(`/forecast-runs/${runRes.body.run.id}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);

    // GET /forecasts
    const fcRes = await request(app.getHttpServer())
      .get(`/forecasts?store_id=${store.id}&product_id=${prod.id}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(fcRes.body.total).toBe(7);

    // GET /recommendations & GET /recommendations/:id
    const recList = await request(app.getHttpServer())
      .get(`/recommendations?store_id=${store.id}&family=${encodeURIComponent(prod.category)}&risk_flag=stockout`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(recList.body.items.length).toBeGreaterThan(0);

    const firstRecId = recList.body.items[0].id as number;
    const recDetail = await request(app.getHttpServer())
      .get(`/recommendations/${firstRecId}`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(recDetail.body.explanation).toContain('Expected demand over the next');
    expect(recDetail.body.explanation).toContain('likely range');
    expect(recDetail.body.explanation).toContain('In stock');
    expect(recDetail.body.explanation).toContain('Target stock level');
    expect(recDetail.body.explanation).toContain(
      'The target level includes a safety adjustment calibrated on historical data, so it can be below expected demand.',
    );
    expect(recDetail.body.explanation).not.toContain('P10-P90');
    expect(recDetail.body.explanation).not.toContain('Order-up-to');
    expect(recDetail.body.forecasts).toHaveLength(7);

    // GET /sales-history valid + > 400 days returns 400
    const shOk = await request(app.getHttpServer())
      .get(`/sales-history?store_id=${store.id}&product_id=${prod.id}&from=2017-07-01&to=2017-07-20`)
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(200);
    expect(shOk.body.total).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .get('/sales-history?from=2016-01-01&to=2017-08-15')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(400);
  });

  it('allows admin to trigger POST /forecast-runs and rejects purchasing_staff with 403', async () => {
    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${purchasingToken}`)
      .expect(403);

    const res = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(res.body.run.status).toBe('succeeded');
  });

  it('returns 409 when a forecast run is already running', async () => {
    await prisma.forecastRun.create({
      data: {
        status: ForecastRunStatus.running,
        triggerType: ForecastTriggerType.manual,
        modelName: 'lgbm_quantile',
        modelVersion: 'pending',
        originDate: new Date('2017-07-18T00:00:00.000Z'),
      },
    });

    await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
  });

  it('marks run as failed, rolls back rows, and returns 502 when ML returns error or times out', async () => {
    // 1. ML HTTP 500: "returned an error"
    stubMode = 'error';
    const errRes = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(502);
    expect(errRes.body.code).toBe('ML_ERROR');
    expect(errRes.body.message).toBe('The forecasting service returned an error.');
    expect(errRes.body.cause).toBe('HTTP_500');
    expect(forecastHits).toBe(1); // ML answered: no retry

    const runsAfterErr = await prisma.forecastRun.findMany();
    expect(runsAfterErr).toHaveLength(1);
    expect(runsAfterErr[0].status).toBe('failed');
    expect(runsAfterErr[0].errorMessage).toMatch(/^HTTP_500: .*Simulated ML failure.*POST http:\/\/127\.0\.0\.1:\d+\/forecast\/run/);
    expect(await prisma.demandForecast.count()).toBe(0);
    expect(await prisma.replenishmentRecommendation.count()).toBe(0);

    // 2. ML timeout: "could not be reached", with the timeout as root cause
    stubMode = 'delay';
    stubDelayMs = 600;
    process.env.ML_TIMEOUT_MS = '150';

    const timeoutRes = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(502);
    expect(timeoutRes.body.code).toBe('ML_UNREACHABLE');
    expect(timeoutRes.body.message).toBe('The forecasting service could not be reached.');
    expect(timeoutRes.body.cause).toBe('ML_TIMEOUT');
    expect(forecastHits).toBe(2); // processing timeout: no retry

    const runsAfterTimeout = await prisma.forecastRun.findMany({ orderBy: { id: 'desc' } });
    expect(runsAfterTimeout).toHaveLength(2);
    expect(runsAfterTimeout[0].status).toBe('failed');
    expect(runsAfterTimeout[0].errorMessage).toMatch(/^ML_TIMEOUT: .*timeout 150 ms/);
    expect(await prisma.demandForecast.count()).toBe(0);
    expect(await prisma.replenishmentRecommendation.count()).toBe(0);
  });

  it('stores the root network code, not just "fetch failed", when ML refuses the connection', async () => {
    // A port that was just bound and released: nothing listens there.
    const closed = http.createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', () => resolve()));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    const stubUrl = process.env.ML_SERVICE_URL;
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${closedPort}`;
    try {
      const res = await request(app.getHttpServer())
        .post('/forecast-runs')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(502);
      expect(res.body.code).toBe('ML_UNREACHABLE');
      expect(res.body.cause).toBe('ECONNREFUSED');
    } finally {
      process.env.ML_SERVICE_URL = stubUrl;
    }

    const [run] = await prisma.forecastRun.findMany();
    expect(run.status).toBe('failed');
    expect(run.errorMessage).toMatch(/^ECONNREFUSED: .*GET http:\/\/127\.0\.0\.1:\d+\/health, attempt 3\/3/);
    expect(run.errorMessage).not.toBe('fetch failed');
  });

  it('retries a dropped connection to ML and then succeeds', async () => {
    dropForecastRequests = 1;
    const warn = vi.spyOn(Logger.prototype, 'warn');
    let res: request.Response;
    try {
      res = await request(app.getHttpServer())
        .post('/forecast-runs')
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(201);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/retrying in 20 ms: POST .*\/forecast\/run attempt=1\/3 .*cause\.code=(UND_ERR_SOCKET|ECONNRESET)/),
      );
    } finally {
      warn.mockRestore();
    }

    expect(res.body.run.status).toBe('succeeded');
    expect(forecastHits).toBe(2);
    expect(await prisma.demandForecast.count()).toBeGreaterThan(0);
  });

  it('returns 502 "could not be reached" and fails the run when every retry is dropped', async () => {
    dropForecastRequests = 10;
    const res = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(502);

    expect(res.body.code).toBe('ML_UNREACHABLE');
    expect(res.body.message).toBe('The forecasting service could not be reached.');
    expect(['UND_ERR_SOCKET', 'ECONNRESET']).toContain(res.body.cause);
    expect(forecastHits).toBe(3); // 1 attempt + 2 retries

    const [run] = await prisma.forecastRun.findMany();
    expect(run.status).toBe('failed');
    expect(run.errorMessage).toMatch(/^(UND_ERR_SOCKET|ECONNRESET): .*POST .*\/forecast\/run, attempt 3\/3/);
    expect(await prisma.demandForecast.count()).toBe(0);
    expect(await prisma.replenishmentRecommendation.count()).toBe(0);
  });

  it('returns 500 "could not be saved" and rolls back when saving the ML result fails', async () => {
    stubMode = 'bad-data';
    const res = await request(app.getHttpServer())
      .post('/forecast-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(500);
    expect(res.body.code).toBe('FORECAST_SAVE_FAILED');
    expect(res.body.message).toBe('The forecast could not be saved.');

    const [run] = await prisma.forecastRun.findMany();
    expect(run.status).toBe('failed');
    expect(run.errorMessage).toMatch(/^INTERNAL /);
    expect(await prisma.demandForecast.count()).toBe(0);
    expect(await prisma.replenishmentRecommendation.count()).toBe(0);
  });
});
