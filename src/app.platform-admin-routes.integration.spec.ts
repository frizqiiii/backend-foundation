import request from 'supertest';
import { mockDeep } from 'jest-mock-extended';
import type { DeepMockProxy } from 'jest-mock-extended';
import type { PrismaClient } from '@prisma/client';
import type { Application } from 'express';

/**
 * `createApp()` sungguhan lewat `supertest` (auth JWT, RBAC, dan `requirePlatformAdmin` asli), Prisma di-mock.
 * Membuktikan route yang mengelola tenant LAIN hanya terbuka untuk admin platform (ADMIN tanpa tenant): ADMIN yang
 * terikat tenant mendapat 403 dan TIDAK ada data tenant yang dibaca atau diubah.
 */
jest.mock('./shared/config/database', () => {
  const prismaMockInstance = mockDeep<PrismaClient>();
  return { prisma: prismaMockInstance, prismaRead: prismaMockInstance };
});

// `PUT /auth/admin/sso/:slug` kini memeriksa `issuerUrl` lewat guard SSRF (temuan S2) yang me-resolve DNS; spec ini
// tentang OTORISASI route, jadi guard di-mock agar tidak bergantung pada jaringan.
jest.mock('./shared/security/ssrf-guard', () => ({
  assertSafeOutboundUrl: jest.fn().mockResolvedValue(undefined),
}));

jest.setTimeout(30_000);

interface Harness {
  app: Application;
  prismaMock: DeepMockProxy<PrismaClient>;
  token: string;
}

function buildHarness(owner: { role: string; tenantId: string | null }): Harness {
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
    prismaMock.user.findFirst.mockResolvedValue({ id: 'admin-1', ...owner } as never);
    prismaMock.tenant.findMany.mockResolvedValue([] as never);
    prismaMock.tenant.count.mockResolvedValue(0 as never);
    prismaMock.tenant.findFirst.mockResolvedValue(null as never);
    prismaMock.$transaction.mockImplementation((arg: unknown) => {
      if (typeof arg === 'function') {
        return arg(prismaMock);
      }
      return Promise.all(arg as Promise<unknown>[]);
    });

    harness = {
      app: appModule.createApp(),
      prismaMock,
      token: jwtHelper.sign({
        id: 'admin-1',
        email: 'admin-1@example.com',
        role: 'ADMIN',
      } as never),
    };
  });
  return harness;
}

const SSO_BODY = {
  issuerUrl: 'https://idp.example.com',
  clientId: 'client',
  clientSecret: 'secret',
  allowedEmailDomain: 'acme.com',
};

const ROUTES: Array<{ name: string; call: (h: Harness) => request.Test }> = [
  {
    name: 'GET /tenants',
    call: (h) => request(h.app).get('/api/v1/tenants').set('Authorization', `Bearer ${h.token}`),
  },
  {
    name: 'PATCH /tenants/:id/status',
    call: (h) =>
      request(h.app)
        .patch('/api/v1/tenants/t-1/status')
        .set('Authorization', `Bearer ${h.token}`)
        .send({ status: 'SUSPENDED' }),
  },
  {
    name: 'GET /auth/admin/sso/:slug',
    call: (h) =>
      request(h.app).get('/api/v1/auth/admin/sso/acme').set('Authorization', `Bearer ${h.token}`),
  },
  {
    name: 'PUT /auth/admin/sso/:slug',
    call: (h) =>
      request(h.app)
        .put('/api/v1/auth/admin/sso/acme')
        .set('Authorization', `Bearer ${h.token}`)
        .send(SSO_BODY),
  },
];

describe('Route pengelolaan tenant hanya untuk admin platform', () => {
  it.each(ROUTES.map((r) => [r.name, r] as const))(
    'ADMIN terikat tenant ditolak 403 di %s, tanpa membaca/mengubah tenant',
    async (_name, route) => {
      const h = buildHarness({ role: 'ADMIN', tenantId: 'tenant-default' });

      const res = await route.call(h);

      expect(res.status).toBe(403);
      expect(h.prismaMock.tenant.findMany).not.toHaveBeenCalled();
      expect(h.prismaMock.tenant.findFirst).not.toHaveBeenCalled();
      expect(h.prismaMock.tenant.update).not.toHaveBeenCalled();
      expect(h.prismaMock.ssoConnection.upsert).not.toHaveBeenCalled();
    }
  );

  it.each(ROUTES.map((r) => [r.name, r] as const))(
    'admin platform (ADMIN tanpa tenant) lolos otorisasi di %s',
    async (_name, route) => {
      const h = buildHarness({ role: 'ADMIN', tenantId: null });

      const res = await route.call(h);

      expect(res.status).not.toBe(403);
      expect(res.status).not.toBe(401);
    }
  );
});

/**
 * F-P1-05 — `GET /auth/admin/audit/integrity` memverifikasi hash chain audit yang GLOBAL lintas tenant dengan memuat
 * SELURUH baris `audit_logs` ke memori. Cukup `audit.read` (ADMIN) dulu berarti admin tenant mana pun bisa memicu beban
 * itu berulang kali dan menerima id baris audit milik tenant lain, jadi endpoint ini hanya untuk admin platform.
 */
describe('F-P1-05 — GET /auth/admin/audit/integrity hanya untuk admin platform', () => {
  const callIntegrity = (h: Harness, headers: Record<string, string> = {}): request.Test => {
    let t = request(h.app)
      .get('/api/v1/auth/admin/audit/integrity')
      .set('Authorization', `Bearer ${h.token}`);
    for (const [key, value] of Object.entries(headers)) {
      t = t.set(key, value);
    }
    return t;
  };

  it('ADMIN terikat tenant ditolak 403 TANPA membaca tabel audit sama sekali (tanpa beban O(N))', async () => {
    const h = buildHarness({ role: 'ADMIN', tenantId: 'tenant-default' });

    const res = await callIntegrity(h);

    expect(res.status).toBe(403);
    expect(h.prismaMock.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('ADMIN terikat tenant tetap ditolak 403 walau mengirim header X-Tenant-ID (tenant sendiri)', async () => {
    const h = buildHarness({ role: 'ADMIN', tenantId: 'tenant-default' });
    h.prismaMock.tenant.findFirst.mockResolvedValue({
      id: 'tenant-default',
      slug: 'default',
      name: 'Default',
      status: 'ACTIVE',
      plan: 'PRO',
      selfSignupEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    } as never);

    const res = await callIntegrity(h, { 'X-Tenant-ID': 'default' });

    expect(res.status).toBe(403);
    expect(h.prismaMock.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('admin platform (ADMIN tanpa tenant) tetap bisa: 200 dan chain diverifikasi', async () => {
    const h = buildHarness({ role: 'ADMIN', tenantId: null });
    h.prismaMock.auditLog.findMany.mockResolvedValue([] as never);

    const res = await callIntegrity(h);

    expect(res.status).toBe(200);
    expect(h.prismaMock.auditLog.findMany).toHaveBeenCalledTimes(1);
  });
});
