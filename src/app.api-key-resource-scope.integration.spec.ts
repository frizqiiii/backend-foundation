import crypto from 'node:crypto';
import request from 'supertest';
import { mockDeep } from 'jest-mock-extended';
import type { DeepMockProxy } from 'jest-mock-extended';
import type { PrismaClient } from '@prisma/client';
import type { Application } from 'express';

/**
 * F-P1-13 — rute sumber daya (produk, event, webhook, upload) hanya dijaga `authMiddleware`, sehingga key yang scope-nya
 * SEMPIT (di sini hanya `event.read`) tetap bisa menulis/menghapus dan mendaftarkan webhook dengan hak penuh pemiliknya.
 *
 * `createApp()` sungguhan, Prisma di-mock. Dikunci: key tanpa scope yang tepat -> 403 tanpa efek; key dengan scope yang
 * tepat dan sesi JWT tidak ditolak oleh guard scope.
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

const NARROW_KEY = 'bfk_kunci_sempit_untuk_test_f_p1_13';
const WEBHOOK_KEY = 'bfk_kunci_webhook_untuk_test_f_p1_13';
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
    const keys: Record<string, { id: string; scopes: string[] }> = {
      [sha256(NARROW_KEY)]: { id: 'key-narrow', scopes: ['event.read'] },
      [sha256(WEBHOOK_KEY)]: { id: 'key-webhook', scopes: ['webhook.manage'] },
    };
    prismaMock.apiKey.findUnique.mockImplementation(((args: { where: { keyHash: string } }) =>
      Promise.resolve(
        keys[args.where.keyHash]
          ? {
              id: keys[args.where.keyHash].id,
              userId: OWNER_ID,
              tenantId: null,
              name: 'partner',
              keyPrefix: 'bfk_kunci_se',
              keyHash: args.where.keyHash,
              scopes: keys[args.where.keyHash].scopes,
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
  scope: string;
  call: (app: Application) => request.Test;
}

const ROUTES: RouteCase[] = [
  {
    name: 'POST /products',
    scope: 'product.create',
    call: (a) => request(a).post('/api/v1/products').send({ name: 'P', price: 1 }),
  },
  {
    name: 'PATCH /products/:id/upgrade',
    scope: 'product.update',
    call: (a) => request(a).patch('/api/v1/products/p1/upgrade').send({}),
  },
  {
    name: 'DELETE /products/:id',
    scope: 'product.delete',
    call: (a) => request(a).delete('/api/v1/products/p1'),
  },
  {
    name: 'PATCH /events/:id',
    scope: 'event.update',
    call: (a) => request(a).patch('/api/v1/events/e1').send({ title: 'x' }),
  },
  {
    name: 'DELETE /events/:id',
    scope: 'event.delete',
    call: (a) => request(a).delete('/api/v1/events/e1'),
  },
  {
    name: 'POST /webhooks',
    scope: 'webhook.manage',
    call: (a) =>
      request(a)
        .post('/api/v1/webhooks')
        .send({ url: 'https://example.com/hook', events: ['product.created'] }),
  },
  {
    name: 'GET /webhooks',
    scope: 'webhook.manage',
    call: (a) => request(a).get('/api/v1/webhooks'),
  },
  {
    name: 'DELETE /webhooks/:id',
    scope: 'webhook.manage',
    call: (a) => request(a).delete('/api/v1/webhooks/w1'),
  },
  {
    name: 'GET /upload/:id',
    scope: 'upload.read',
    call: (a) => request(a).get('/api/v1/upload/u1'),
  },
  {
    name: 'DELETE /upload/:id',
    scope: 'upload.delete',
    call: (a) => request(a).delete('/api/v1/upload/u1'),
  },
];

const SCOPE_MESSAGE = /tidak memiliki scope/;

describe('F-P1-13 — scope API key ditegakkan di rute produk, event, webhook dan upload', () => {
  it.each(ROUTES)(
    '$name dengan API key tanpa scope yang tepat -> 403 dan tanpa efek tulis',
    async (route) => {
      const { app, prismaMock } = buildHarness();

      const res = await route.call(app).set('Authorization', `Bearer ${NARROW_KEY}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toContain(route.scope);
      expect(prismaMock.product.create).not.toHaveBeenCalled();
      expect(prismaMock.product.update).not.toHaveBeenCalled();
      expect(prismaMock.event.update).not.toHaveBeenCalled();
      expect(prismaMock.event.delete).not.toHaveBeenCalled();
      expect(prismaMock.webhookEndpoint.create).not.toHaveBeenCalled();
      expect(prismaMock.fileUpload.delete).not.toHaveBeenCalled();
    }
  );

  it.each(ROUTES)('$name dengan sesi JWT tidak ditolak oleh guard scope', async (route) => {
    const { app, jwt } = buildHarness();

    const res = await route.call(app).set('Authorization', `Bearer ${jwt}`);

    expect(String(res.body?.message ?? '')).not.toMatch(SCOPE_MESSAGE);
  });

  it('key dengan scope yang tepat (webhook.manage) lolos guard di GET /webhooks dan hanya itu', async () => {
    const { app, prismaMock } = buildHarness();
    prismaMock.webhookEndpoint.findMany.mockResolvedValue([]);

    const ok = await request(app)
      .get('/api/v1/webhooks')
      .set('Authorization', `Bearer ${WEBHOOK_KEY}`);
    expect(ok.status).toBe(200);

    const other = await request(app)
      .delete('/api/v1/events/e1')
      .set('Authorization', `Bearer ${WEBHOOK_KEY}`);
    expect(other.status).toBe(403);
    expect(other.body.message).toContain('event.delete');
  });
});
