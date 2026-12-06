import request from 'supertest';
import { mockDeep } from 'jest-mock-extended';
import type { DeepMockProxy } from 'jest-mock-extended';
import type { PrismaClient } from '@prisma/client';
import type { Application } from 'express';

/**
 * F-P1-04 — `GET/DELETE /upload/:id`: `upload.moderate` (ADMIN) berlaku global karena `file_uploads` tidak punya kolom
 * tenant dan tidak ber-RLS. Spec ini memakai `createApp()` sungguhan (JWT, tenant middleware, binding S1), Prisma dan
 * object storage di-mock, dan membuktikan jalur moderasi dibatasi ke tenant pemanggil, sementara pemilik file dan
 * ADMIN platform tidak terpengaruh.
 */
jest.mock('./shared/config/database', () => {
  const prismaMockInstance = mockDeep<PrismaClient>();
  return { prisma: prismaMockInstance, prismaRead: prismaMockInstance };
});
jest.mock('./shared/integrations/storage', () => ({
  objectStorageProvider: { upload: jest.fn(), delete: jest.fn() },
}));

jest.setTimeout(30_000);

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const SLUG_A = 'acme';

interface Harness {
  app: Application;
  prismaMock: DeepMockProxy<PrismaClient>;
  storageDelete: jest.Mock;
  token: string;
}

function userRow(id: string, role: string, tenantId: string | null): Record<string, unknown> {
  return { id, email: `${id}@example.com`, name: id, role, tenantId, deletedAt: null };
}

function fileRow(id: string, userId: string): Record<string, unknown> {
  return {
    id,
    userId,
    key: `uploads/${id}`,
    url: `https://storage.example.com/uploads/${id}`,
    originalName: `${id}.png`,
    mimetype: 'image/png',
    sizeBytes: 10,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function buildHarness(actor: { role: string; tenantId: string | null }): Harness {
  let harness!: Harness;
  jest.isolateModules(() => {
    /* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports */
    const database =
      require('./shared/config/database') as typeof import('./shared/config/database');
    const storage =
      require('./shared/integrations/storage') as typeof import('./shared/integrations/storage');
    const appModule = require('./app') as typeof import('./app');
    const { jwtHelper } = require('./shared/utils/jwt') as typeof import('./shared/utils/jwt');
    /* eslint-enable @typescript-eslint/no-var-requires, @typescript-eslint/consistent-type-imports */
    const prismaMock = database.prisma as unknown as DeepMockProxy<PrismaClient>;

    const users: Record<string, Record<string, unknown>> = {
      'actor-1': userRow('actor-1', actor.role, actor.tenantId),
      'victim-a': userRow('victim-a', 'USER', TENANT_A),
      'victim-b': userRow('victim-b', 'USER', TENANT_B),
    };
    const files: Record<string, Record<string, unknown>> = {
      'file-own': fileRow('file-own', 'actor-1'),
      'file-a': fileRow('file-a', 'victim-a'),
      'file-b': fileRow('file-b', 'victim-b'),
    };
    const userById = (args: { where?: { id?: string } }): Record<string, unknown> | null =>
      users[args?.where?.id ?? ''] ?? null;

    prismaMock.blacklistedToken.findUnique.mockResolvedValue(null);
    prismaMock.user.findFirst.mockImplementation(((args: { where?: { id?: string } }) =>
      Promise.resolve(userById(args))) as never);
    prismaMock.user.findUnique.mockImplementation(((args: { where?: { id?: string } }) =>
      Promise.resolve(userById(args))) as never);
    prismaMock.fileUpload.findUnique.mockImplementation(((args: { where: { id: string } }) =>
      Promise.resolve(files[args.where.id] ?? null)) as never);
    prismaMock.fileUpload.delete.mockResolvedValue({} as never);
    prismaMock.activityLog.create.mockResolvedValue({} as never);
    prismaMock.auditLog.create.mockResolvedValue({} as never);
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
      slug: SLUG_A,
      name: 'Acme',
      status: 'ACTIVE',
      plan: 'PRO',
      selfSignupEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    } as never);

    const storageDelete = storage.objectStorageProvider.delete as jest.Mock;
    storageDelete.mockReset();
    storageDelete.mockResolvedValue(undefined);

    harness = {
      app: appModule.createApp(),
      prismaMock,
      storageDelete,
      token: jwtHelper.sign({
        id: 'actor-1',
        email: 'actor-1@example.com',
        role: actor.role,
      } as never),
    };
  });
  return harness;
}

function call(
  h: Harness,
  method: 'get' | 'delete',
  fileId: string,
  headers: Record<string, string> = {}
): request.Test {
  let t = request(h.app)
    [method](`/api/v1/upload/${fileId}`)
    .set('Authorization', `Bearer ${h.token}`);
  for (const [key, value] of Object.entries(headers)) {
    t = t.set(key, value);
  }
  return t;
}

function expectNothingDeleted(h: Harness): void {
  expect(h.storageDelete).not.toHaveBeenCalled();
  expect(h.prismaMock.fileUpload.delete).not.toHaveBeenCalled();
}

describe('F-P1-04 — /upload/:id: jalur moderasi dibatasi ke tenant (file_uploads tanpa RLS)', () => {
  describe('ADMIN terikat tenant-a, TANPA header X-Tenant-ID, file milik user lain', () => {
    it.each(['get', 'delete'] as const)('%s file tenant-b -> 403, tanpa efek', async (method) => {
      const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

      const res = await call(h, method, 'file-b');

      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('file-b.png');
      expectNothingDeleted(h);
    });
  });

  describe('ADMIN terikat tenant-a DENGAN header tenant-a, file milik user tenant-b', () => {
    it.each(['get', 'delete'] as const)(
      '%s -> 404 (keberadaan file tenant lain tidak dibocorkan), tanpa efek',
      async (method) => {
        const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

        const res = await call(h, method, 'file-b', { 'X-Tenant-ID': SLUG_A });

        expect(res.status).toBe(404);
        expect(JSON.stringify(res.body)).not.toContain('file-b.png');
        expectNothingDeleted(h);
      }
    );
  });

  describe('ADMIN terikat tenant-a DENGAN header tenant-a, file milik user tenant-a (moderasi normal)', () => {
    it('GET -> 200', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

      const res = await call(h, 'get', 'file-a', { 'X-Tenant-ID': SLUG_A });

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe('file-a');
    });

    it('DELETE -> 200 dan objek storage + baris terhapus', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

      const res = await call(h, 'delete', 'file-a', { 'X-Tenant-ID': SLUG_A });

      expect(res.status).toBe(200);
      expect(h.storageDelete).toHaveBeenCalledWith('uploads/file-a');
      expect(h.prismaMock.fileUpload.delete).toHaveBeenCalled();
    });
  });

  describe('ADMIN platform (tanpa tenant), tanpa header — fitur lintas tenant tetap berfungsi', () => {
    it('GET file tenant-b -> 200', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: null });

      const res = await call(h, 'get', 'file-b');

      expect(res.status).toBe(200);
    });
  });

  describe('perilaku yang TIDAK boleh berubah', () => {
    it('USER pemilik file mengakses file sendiri tanpa header -> 200', async () => {
      const h = buildHarness({ role: 'USER', tenantId: TENANT_A });

      const res = await call(h, 'get', 'file-own');

      expect(res.status).toBe(200);
    });

    it('USER non-pemilik (tanpa upload.moderate) tanpa header -> 403 dengan pesan service lama', async () => {
      const h = buildHarness({ role: 'USER', tenantId: TENANT_A });

      const res = await call(h, 'get', 'file-b');

      expect(res.status).toBe(403);
      expect(res.body.message).toContain('milik Anda sendiri');
    });

    it('file yang tidak ada -> 404 dari service', async () => {
      const h = buildHarness({ role: 'ADMIN', tenantId: TENANT_A });

      const res = await call(h, 'get', 'tidak-ada', { 'X-Tenant-ID': SLUG_A });

      expect(res.status).toBe(404);
    });
  });
});
