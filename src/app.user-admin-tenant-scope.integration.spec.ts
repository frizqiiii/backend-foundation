import request from 'supertest';
import { mockDeep } from 'jest-mock-extended';
import type { DeepMockProxy } from 'jest-mock-extended';
import type { PrismaClient } from '@prisma/client';
import type { Application } from 'express';

/**
 * F-P1-03 — route admin yang menerima `:id` user dari path (`GET /users`, `DELETE /users/:id`,
 * `POST /users/admin/:id/erasure`, `GET /auth/admin/users/:id/login-history`) beroperasi pada tabel `users`, yang TIDAK
 * punya RLS (RLS hanya di products, events, api_keys, webhook_endpoints, export_jobs). Isolasi tenant untuk tabel ini
 * hanya bisa datang dari kode aplikasi. Spec ini memakai `createApp()` sungguhan (JWT, RBAC, tenant middleware, binding
 * S1), Prisma di-mock, dan membuktikan:
 *  - ADMIN yang terikat tenant TIDAK bisa memakai route ini tanpa header `X-Tenant-ID` (itu mode platform);
 *  - dengan header, ia hanya bisa menyentuh user di tenant-nya sendiri (user tenant lain -> 404, tanpa efek);
 *  - ADMIN platform (tanpa tenant) tetap bisa, sehingga fitur yang ada tidak hilang.
 */
jest.mock('./shared/config/database', () => {
  const prismaMockInstance = mockDeep<PrismaClient>();
  return { prisma: prismaMockInstance, prismaRead: prismaMockInstance };
});

jest.setTimeout(30_000);

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

interface Harness {
  app: Application;
  prismaMock: DeepMockProxy<PrismaClient>;
  token: string;
}

function userRow(id: string, role: string, tenantId: string | null): Record<string, unknown> {
  return {
    id,
    email: `${id}@example.com`,
    name: id,
    role,
    tenantId,
    deletedAt: null,
    erasedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

/** Pengguna yang login (`actor-1`) + dua korban: satu di tenant-a, satu di tenant-b, dan satu admin platform. */
function buildHarness(actor: { role: string; tenantId: string | null }): Harness {
  let harness!: Harness;
  jest.isolateModules(() => {
    /* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports */
    const database =
      require('./shared/config/database') as typeof import('./shared/config/database');
    const appModule = require('./app') as typeof import('./app');
    const { jwtHelper } = require('./shared/utils/jwt') as typeof import('./shared/utils/jwt');
    /* eslint-enable @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports */
    const prismaMock = database.prisma as unknown as DeepMockProxy<PrismaClient>;

    const users: Record<string, Record<string, unknown>> = {
      'actor-1': userRow('actor-1', actor.role, actor.tenantId),
      'victim-a': userRow('victim-a', 'USER', TENANT_A),
      'victim-b': userRow('victim-b', 'USER', TENANT_B),
      'platform-1': userRow('platform-1', 'ADMIN', null),
    };
    const byId = (args: { where?: { id?: string } }): Record<string, unknown> | null =>
      users[args?.where?.id ?? ''] ?? null;

    prismaMock.blacklistedToken.findUnique.mockResolvedValue(null);
    prismaMock.user.findFirst.mockImplementation(((args: { where?: { id?: string } }) =>
      Promise.resolve(byId(args))) as never);
    prismaMock.user.findUnique.mockImplementation(((args: { where?: { id?: string } }) =>
      Promise.resolve(byId(args))) as never);
    prismaMock.user.findMany.mockResolvedValue([] as never);
    prismaMock.user.count.mockResolvedValue(0 as never);
    prismaMock.user.update.mockImplementation(((args: { where: { id: string } }) =>
      Promise.resolve(users[args.where.id])) as never);
    prismaMock.auditLog.create.mockResolvedValue({} as never);
    prismaMock.auditLog.findMany.mockResolvedValue([] as never);
    prismaMock.auditLog.count.mockResolvedValue(0 as never);
    prismaMock.$queryRaw.mockResolvedValue([{ lastHash: null }] as never);
    prismaMock.$executeRaw.mockResolvedValue(1 as never);
    prismaMock.$transaction.mockImplementation((arg: unknown) => {
      if (typeof arg === 'function') {
        return arg(prismaMock);
      }
      return Promise.all(arg as Promise<unknown>[]);
    });
    prismaMock.tenant.findFirst.mockResolvedValue({
      id: TENANT_A,
      slug: 'acme',
      name: 'Acme',
      status: 'ACTIVE',
      plan: 'PRO',
      selfSignupEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    } as never);

    harness = {
      app: appModule.createApp(),
      prismaMock,
      token: jwtHelper.sign({
        id: 'actor-1',
        email: 'actor-1@example.com',
        role: 'ADMIN',
      } as never),
    };
  });
  return harness;
}

const SLUG_A = 'acme';

interface RouteCase {
  name: string;
  call: (h: Harness, headers?: Record<string, string>) => request.Test;
}

function authed(
  h: Harness,
  test: request.Test,
  headers: Record<string, string> = {}
): request.Test {
  let t = test.set('Authorization', `Bearer ${h.token}`);
  for (const [key, value] of Object.entries(headers)) {
    t = t.set(key, value);
  }
  return t;
}

const TARGET = 'victim-b';

const ROUTES: RouteCase[] = [
  {
    name: 'GET /users',
    call: (h, headers) => authed(h, request(h.app).get('/api/v1/users'), headers),
  },
  {
    name: `DELETE /users/${TARGET}`,
    call: (h, headers) => authed(h, request(h.app).delete(`/api/v1/users/${TARGET}`), headers),
  },
  {
    name: `POST /users/admin/${TARGET}/erasure`,
    call: (h, headers) =>
      authed(h, request(h.app).post(`/api/v1/users/admin/${TARGET}/erasure`), headers),
  },
  {
    name: `GET /auth/admin/users/${TARGET}/login-history`,
    call: (h, headers) =>
      authed(h, request(h.app).get(`/api/v1/auth/admin/users/${TARGET}/login-history`), headers),
  },
];

function expectNoUserWrite(h: Harness): void {
  expect(h.prismaMock.user.update).not.toHaveBeenCalled();
  expect(h.prismaMock.auditLog.create).not.toHaveBeenCalled();
}

describe('F-P1-03 — route admin user: isolasi tenant (tabel users tanpa RLS)', () => {
  describe('ADMIN terikat tenant-a, TANPA header X-Tenant-ID (mode platform terlarang)', () => {
    it.each(ROUTES)(
      '$name -> 403 dan tidak ada data user/audit yang dibaca atau diubah',
      async (route) => {
        const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

        const res = await route.call(h);

        expect(res.status).toBe(403);
        expect(h.prismaMock.user.findMany).not.toHaveBeenCalled();
        expect(h.prismaMock.auditLog.findMany).not.toHaveBeenCalled();
        expectNoUserWrite(h);
      }
    );
  });

  describe('ADMIN terikat tenant-a DENGAN header tenant-a, target user tenant-b', () => {
    it.each(ROUTES.filter((r) => r.name !== 'GET /users'))(
      '$name -> 404 (keberadaan user tenant lain tidak dibocorkan) dan tanpa efek',
      async (route) => {
        const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

        const res = await route.call(h, { 'X-Tenant-ID': SLUG_A });

        expect(res.status).toBe(404);
        expect(h.prismaMock.auditLog.findMany).not.toHaveBeenCalled();
        expectNoUserWrite(h);
      }
    );

    it('GET /users -> 200 dan query dibatasi ke tenant-a', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

      const res = await ROUTES[0].call(h, { 'X-Tenant-ID': SLUG_A });

      expect(res.status).toBe(200);
      expect(h.prismaMock.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ tenantId: TENANT_A }) })
      );
    });
  });

  describe('ADMIN terikat tenant-a DENGAN header tenant-a, target user tenant-a sendiri', () => {
    it('DELETE /users/victim-a -> 200 (fitur normal tidak rusak)', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

      const res = await authed(h, request(h.app).delete('/api/v1/users/victim-a'), {
        'X-Tenant-ID': SLUG_A,
      });

      expect(res.status).toBe(200);
      expect(h.prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'victim-a' } })
      );
    });
  });

  describe('ADMIN platform (tanpa tenant), tanpa header — fitur lintas tenant TETAP berfungsi', () => {
    it('DELETE /users/victim-b -> 200', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: null });

      const res = await ROUTES[1].call(h);

      expect(res.status).toBe(200);
      expect(h.prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: TARGET } })
      );
    });

    it('GET /users -> 200 (tanpa filter tenant)', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: null });

      const res = await ROUTES[0].call(h);

      expect(res.status).toBe(200);
    });
  });
});
