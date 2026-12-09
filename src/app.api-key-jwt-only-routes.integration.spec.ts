import crypto from 'node:crypto';
import request from 'supertest';
import { mockDeep } from 'jest-mock-extended';
import type { DeepMockProxy } from 'jest-mock-extended';
import type { PrismaClient } from '@prisma/client';
import type { Application } from 'express';

/**
 * F-P1-12 — rute kredensial dan akun (manajemen API key, MFA, sesi, riwayat login, erasure akun) hanya dijaga
 * `authMiddleware`; scope API key hanya ditegakkan oleh `requirePermission`, jadi key yang scope-nya SEMPIT (di sini
 * hanya `event.read`) tetap lolos ke rute-rute itu dengan hak penuh pemiliknya. Contoh paling jelas: `POST /api-keys`
 * tanpa `scopes` membuat key BARU yang mewarisi SELURUH permission role pemilik (ADMIN), sehingga key yang bocor bisa
 * dipakai untuk mencetak key yang lebih kuat dan tidak ikut tercabut saat key aslinya dicabut.
 *
 * `createApp()` sungguhan (auth JWT/API key, RBAC, controller, service), Prisma di-mock. Jaminan yang dikunci: rute-rute
 * ini HANYA untuk sesi login (JWT); API key apa pun scope-nya ditolak 403 tanpa efek, dan JWT tetap bekerja.
 */
const gatewayState = { calls: 0 };

jest.mock('./shared/config/database', () => {
  const prismaMockInstance = mockDeep<PrismaClient>();
  return { prisma: prismaMockInstance, prismaRead: prismaMockInstance };
});
jest.mock('./shared/security/api-key-gateway', () => ({
  enforcePartnerApiGatewayLimit: async (): Promise<void> => {
    gatewayState.calls += 1;
  },
}));

jest.setTimeout(60_000);

const NARROW_KEY = 'bfk_kunci_sempit_untuk_test_f_p1_12';
const OWNER_ID = 'admin-1';

const sha256 = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');

interface Harness {
  app: Application;
  prismaMock: DeepMockProxy<PrismaClient>;
  jwt: string;
}

function buildHarness(): Harness {
  let harness!: Harness;
  jest.isolateModules(() => {
    /* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports */
    const database =
      require('./shared/config/database') as typeof import('./shared/config/database');
    const appModule = require('./app') as typeof import('./app');
    const { jwtHelper } = require('./shared/utils/jwt') as typeof import('./shared/utils/jwt');
    /* eslint-enable @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports */
    const prismaMock = database.prisma as unknown as DeepMockProxy<PrismaClient>;

    prismaMock.blacklistedToken.findUnique.mockResolvedValue(null);
    prismaMock.apiKey.findUnique.mockImplementation(((args: { where: { keyHash: string } }) =>
      Promise.resolve(
        args.where.keyHash === sha256(NARROW_KEY)
          ? {
              id: 'key-narrow',
              userId: OWNER_ID,
              tenantId: null,
              name: 'partner',
              keyPrefix: 'bfk_kunci_se',
              keyHash: args.where.keyHash,
              scopes: ['event.read'],
              lastUsedAt: null,
              expiresAt: null,
              revokedAt: null,
              rateLimitOverridePerMinute: null,
              createdAt: new Date(),
            }
          : null
      )) as never);
    prismaMock.$transaction.mockImplementation(((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => unknown)(prismaMock)
        : Promise.all(arg as Promise<unknown>[])) as never);
    prismaMock.$executeRaw.mockResolvedValue(0 as never);
    prismaMock.$queryRaw.mockResolvedValue([{ lastHash: null }] as never);
    prismaMock.apiKey.update.mockResolvedValue({} as never);
    prismaMock.apiKey.findMany.mockResolvedValue([]);
    prismaMock.apiKey.create.mockImplementation(((args: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'key-new',
        lastUsedAt: null,
        revokedAt: null,
        createdAt: new Date(),
        ...args.data,
      })) as never);
    prismaMock.auditLog.create.mockResolvedValue({} as never);
    const owner = {
      id: OWNER_ID,
      email: 'admin-1@example.com',
      role: 'ADMIN',
      tenantId: null,
      password: null,
      deletedAt: null,
      erasedAt: null,
    };
    prismaMock.user.findFirst.mockResolvedValue(owner as never);
    prismaMock.user.findUnique.mockResolvedValue(owner as never);

    harness = {
      app: appModule.createApp(),
      prismaMock,
      jwt: jwtHelper.sign({ id: OWNER_ID, email: 'admin-1@example.com', role: 'ADMIN' } as never),
    };
  });
  return harness;
}

interface RouteCase {
  name: string;
  call: (app: Application) => request.Test;
}

const ROUTES: RouteCase[] = [
  {
    name: 'POST /api-keys',
    call: (a) => request(a).post('/api/v1/api-keys').send({ name: 'minted' }),
  },
  { name: 'GET /api-keys', call: (a) => request(a).get('/api/v1/api-keys') },
  { name: 'DELETE /api-keys/:id', call: (a) => request(a).delete('/api/v1/api-keys/key-other') },
  { name: 'POST /auth/mfa/setup', call: (a) => request(a).post('/api/v1/auth/mfa/setup') },
  {
    name: 'POST /auth/mfa/confirm',
    call: (a) => request(a).post('/api/v1/auth/mfa/confirm').send({ code: '123456' }),
  },
  {
    name: 'POST /auth/mfa/disable',
    call: (a) => request(a).post('/api/v1/auth/mfa/disable').send({ password: 'x' }),
  },
  { name: 'GET /auth/sessions', call: (a) => request(a).get('/api/v1/auth/sessions') },
  { name: 'DELETE /auth/sessions/:id', call: (a) => request(a).delete('/api/v1/auth/sessions/s1') },
  { name: 'DELETE /auth/sessions', call: (a) => request(a).delete('/api/v1/auth/sessions') },
  { name: 'GET /auth/login-history', call: (a) => request(a).get('/api/v1/auth/login-history') },
  {
    name: 'POST /users/me/erasure',
    call: (a) => request(a).post('/api/v1/users/me/erasure').send({ password: 'x' }),
  },
];

describe('F-P1-12 — rute kredensial/akun hanya untuk sesi login (JWT), bukan API key', () => {
  it('ESKALASI: key sempit (event.read) TIDAK bisa mencetak key baru yang mewarisi seluruh permission pemilik', async () => {
    const { app, prismaMock } = buildHarness();

    const res = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${NARROW_KEY}`)
      // `name` wajib (tanpa itu 422 sebelum sampai ke service); `scopes` SENGAJA tidak diisi = warisi semua permission.
      .send({ name: 'minted' });

    expect(res.status).toBe(403);
    expect(prismaMock.apiKey.create).not.toHaveBeenCalled();
  });

  it.each(ROUTES)(
    '$name dengan API key sempit -> 403 dan tanpa efek pada user/key/sesi',
    async (route) => {
      const { app, prismaMock } = buildHarness();

      const res = await route.call(app).set('Authorization', `Bearer ${NARROW_KEY}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/hanya bisa diakses dengan login/);
      expect(prismaMock.apiKey.create).not.toHaveBeenCalled();
      expect(prismaMock.user.update).not.toHaveBeenCalled();
      expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
      expect(prismaMock.refreshToken.updateMany).not.toHaveBeenCalled();
      expect(prismaMock.refreshToken.deleteMany).not.toHaveBeenCalled();
    }
  );

  describe('sesi login (JWT) tetap bekerja', () => {
    it('POST /api-keys -> 201 dan key tersimpan', async () => {
      const { app, prismaMock, jwt } = buildHarness();

      const res = await request(app)
        .post('/api/v1/api-keys')
        .set('Authorization', `Bearer ${jwt}`)
        .send({ name: 'ci', scopes: ['event.read'] });

      expect(res.status).toBe(201);
      expect(prismaMock.apiKey.create).toHaveBeenCalledTimes(1);
    });

    it('GET /api-keys -> 200', async () => {
      const { app, jwt } = buildHarness();

      const res = await request(app).get('/api/v1/api-keys').set('Authorization', `Bearer ${jwt}`);

      expect(res.status).toBe(200);
    });
  });
});
