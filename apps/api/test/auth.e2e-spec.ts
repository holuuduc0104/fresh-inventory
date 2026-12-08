import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

describe('Auth & RBAC (e2e against seeded MySQL)', () => {
  let app: INestApplication<App>;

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
  });

  afterAll(async () => {
    await app.close();
  });

  async function loginAs(email: string, password = 'Admin@12345') {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });
    return res;
  }

  it('GET /health is public and returns 200', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('POST /auth/login succeeds for all 3 roles and omits password', async () => {
    for (const [email, expectedRole] of [
      ['admin@freshinventory.local', 'admin'],
      ['manager@freshinventory.local', 'inventory_manager'],
      ['purchasing@freshinventory.local', 'purchasing_staff'],
    ]) {
      const res = await loginAs(email);
      expect(res.status).toBe(200);
      expect(typeof res.body.accessToken).toBe('string');
      expect(res.body.user.role).toBe(expectedRole);
      expect(res.body.user.password).toBeUndefined();
    }
  });

  it('POST /auth/login rejects wrong password with 401 and invalid body with 400', async () => {
    const wrong = await loginAs('admin@freshinventory.local', 'WrongPassword!');
    expect(wrong.status).toBe(401);

    const invalid = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'not-an-email', password: '' });
    expect(invalid.status).toBe(400);
  });

  it('GET /auth/me requires JWT and returns current user', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401);

    const login = await loginAs('manager@freshinventory.local');
    const token = login.body.accessToken as string;

    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(me.body.email).toBe('manager@freshinventory.local');
    expect(me.body.role).toBe('inventory_manager');
  });

  it('GET /stores requires JWT and allows any logged-in role', async () => {
    await request(app.getHttpServer()).get('/stores').expect(401);

    for (const email of [
      'admin@freshinventory.local',
      'manager@freshinventory.local',
      'purchasing@freshinventory.local',
    ]) {
      const login = await loginAs(email);
      const res = await request(app.getHttpServer())
        .get('/stores')
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(5);
    }
  });

  it('GET /users enforces admin role (401 missing token, 403 non-admin, 200 admin)', async () => {
    await request(app.getHttpServer()).get('/users').expect(401);

    const purchasing = await loginAs('purchasing@freshinventory.local');
    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${purchasing.body.accessToken}`)
      .expect(403);

    const manager = await loginAs('manager@freshinventory.local');
    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${manager.body.accessToken}`)
      .expect(403);

    const admin = await loginAs('admin@freshinventory.local');
    const res = await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${admin.body.accessToken}`)
      .expect(200);
    expect(res.body.length).toBe(4);
    for (const u of res.body) {
      expect(u.password).toBeUndefined();
    }
  });
});
