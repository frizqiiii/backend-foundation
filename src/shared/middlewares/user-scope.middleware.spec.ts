import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/http-error';
import { runWithTenantContext } from '../tenant/tenant-context';

const findByIdMock = jest.fn();
const findByIdIncludingDeletedMock = jest.fn();

jest.mock('../config/database', () => ({ prisma: {} }));
jest.mock('../../modules/users/user.repository', () => ({
  UserRepository: jest.fn().mockImplementation(() => ({
    findById: findByIdMock,
    findByIdIncludingDeleted: findByIdIncludingDeletedMock,
  })),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const mod = require('./user-scope.middleware');
const { requireTenantOrPlatformAdminForUsers, requireTargetUserInTenantScope } = mod;

const reqOf = (user?: Record<string, unknown>, id = 'target-1'): Request =>
  ({ user, params: { id } }) as unknown as Request;

async function runGuard(
  tenantId: string | null,
  user?: Record<string, unknown>
): Promise<jest.Mock> {
  const next = jest.fn();
  await runWithTenantContext({ tenantId, tenantSlug: tenantId, db: null }, () =>
    requireTenantOrPlatformAdminForUsers(reqOf(user), {} as Response, next as NextFunction)
  );
  return next;
}

async function runTarget(tenantId: string | null): Promise<jest.Mock> {
  const next = jest.fn();
  await runWithTenantContext({ tenantId, tenantSlug: tenantId, db: null }, () =>
    requireTargetUserInTenantScope(reqOf(undefined), {} as Response, next as NextFunction)
  );
  return next;
}

describe('requireTenantOrPlatformAdminForUsers (F-P1-03)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('tanpa req.user: UnauthorizedError', async () => {
    expect(await runGuard(null, undefined)).toHaveBeenCalledWith(expect.any(UnauthorizedError));
  });

  it('dengan header tenant: lolos tanpa query user (ikatan tenant sudah ditegakkan authMiddleware)', async () => {
    const next = await runGuard('tenant-1', { id: 'u1', role: 'ADMIN' });
    expect(next).toHaveBeenCalledWith();
    expect(findByIdMock).not.toHaveBeenCalled();
  });

  it('tanpa header: ADMIN tanpa tenant (admin platform) lolos', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'ADMIN', tenantId: null });
    expect(await runGuard(null, { id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith();
  });

  it('tanpa header: ADMIN yang terikat tenant DITOLAK (tidak boleh naik ke mode platform dengan menghilangkan header)', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'ADMIN', tenantId: 'tenant-1' });
    expect(await runGuard(null, { id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith(
      expect.any(ForbiddenError)
    );
  });

  it('tanpa header: non-ADMIN tanpa tenant DITOLAK', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'USER', tenantId: null });
    expect(await runGuard(null, { id: 'u1', role: 'USER' })).toHaveBeenCalledWith(
      expect.any(ForbiddenError)
    );
  });

  it('tanpa header: role di token ADMIN tetapi di database sudah USER DITOLAK (database yang menentukan)', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'USER', tenantId: null });
    expect(await runGuard(null, { id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith(
      expect.any(ForbiddenError)
    );
  });

  it('tanpa header: user sudah tidak ada DITOLAK', async () => {
    findByIdMock.mockResolvedValue(null);
    expect(await runGuard(null, { id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith(
      expect.any(ForbiddenError)
    );
  });

  it('tanpa header + API key: DITOLAK tanpa query user (key bisa terikat tenant)', async () => {
    const next = await runGuard(null, { id: 'u1', role: 'ADMIN', apiKeyScopes: ['user.manage'] });
    expect(next).toHaveBeenCalledWith(expect.any(ForbiddenError));
    expect(findByIdMock).not.toHaveBeenCalled();
  });

  it('pesan penolakan tidak menyebut "statistik" (endpoint ini bukan statistik)', async () => {
    findByIdMock.mockResolvedValue(null);
    const next = await runGuard(null, { id: 'u1', role: 'ADMIN' });
    const error = next.mock.calls[0][0] as Error;
    expect(error.message).toBe('Tanpa header X-Tenant-ID, endpoint ini hanya untuk admin platform');
    expect(error.message).not.toMatch(/statistik/i);
  });
});

describe('requireTargetUserInTenantScope (F-P1-03)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('mode platform (tanpa tenant): lolos tanpa query', async () => {
    const next = await runTarget(null);
    expect(next).toHaveBeenCalledWith();
    expect(findByIdIncludingDeletedMock).not.toHaveBeenCalled();
  });

  it('mode tenant: target di tenant yang sama lolos', async () => {
    findByIdIncludingDeletedMock.mockResolvedValue({ id: 'target-1', tenantId: 'tenant-1' });
    expect(await runTarget('tenant-1')).toHaveBeenCalledWith();
    expect(findByIdIncludingDeletedMock).toHaveBeenCalledWith('target-1');
  });

  it('mode tenant: target di tenant LAIN -> NotFoundError (bukan Forbidden, keberadaan tidak dibocorkan)', async () => {
    findByIdIncludingDeletedMock.mockResolvedValue({ id: 'target-1', tenantId: 'tenant-2' });
    expect(await runTarget('tenant-1')).toHaveBeenCalledWith(expect.any(NotFoundError));
  });

  it('mode tenant: target admin platform (tenantId null) -> NotFoundError', async () => {
    findByIdIncludingDeletedMock.mockResolvedValue({ id: 'target-1', tenantId: null });
    expect(await runTarget('tenant-1')).toHaveBeenCalledWith(expect.any(NotFoundError));
  });

  it('mode tenant: target yang memang tidak ada dibiarkan lolos (handler memberi 404-nya sendiri)', async () => {
    findByIdIncludingDeletedMock.mockResolvedValue(null);
    expect(await runTarget('tenant-1')).toHaveBeenCalledWith();
  });

  it('error dari database diteruskan ke next (fail-closed, tidak lolos diam-diam)', async () => {
    const boom = new Error('db down');
    findByIdIncludingDeletedMock.mockRejectedValue(boom);
    expect(await runTarget('tenant-1')).toHaveBeenCalledWith(boom);
  });
});
