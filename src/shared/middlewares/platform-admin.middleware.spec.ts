import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError, UnauthorizedError } from '../utils/http-error';

const findByIdMock = jest.fn();

jest.mock('../config/database', () => ({ prisma: {} }));
jest.mock('../../modules/users/user.repository', () => ({
  UserRepository: jest.fn().mockImplementation(() => ({ findById: findByIdMock })),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { requirePlatformAdmin } = require('./platform-admin.middleware');

async function run(user?: Record<string, unknown>): Promise<jest.Mock> {
  const next = jest.fn();
  await requirePlatformAdmin({ user } as unknown as Request, {} as Response, next as NextFunction);
  return next;
}

describe('requirePlatformAdmin', () => {
  beforeEach(() => jest.clearAllMocks());

  it('tanpa req.user: UnauthorizedError', async () => {
    expect(await run(undefined)).toHaveBeenCalledWith(expect.any(UnauthorizedError));
  });

  it('ADMIN tanpa tenant (admin platform) lolos', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'ADMIN', tenantId: null });
    expect(await run({ id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith();
    expect(findByIdMock).toHaveBeenCalledWith('u1');
  });

  it('ADMIN yang terikat tenant DITOLAK', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'ADMIN', tenantId: 'tenant-1' });
    expect(await run({ id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith(expect.any(ForbiddenError));
  });

  it('non-ADMIN tanpa tenant DITOLAK', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'USER', tenantId: null });
    expect(await run({ id: 'u1', role: 'USER' })).toHaveBeenCalledWith(expect.any(ForbiddenError));
  });

  it('keputusan memakai role di database, bukan klaim token yang basi', async () => {
    findByIdMock.mockResolvedValue({ id: 'u1', role: 'USER', tenantId: null });
    expect(await run({ id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith(expect.any(ForbiddenError));
  });

  it('user sudah tidak ada DITOLAK', async () => {
    findByIdMock.mockResolvedValue(null);
    expect(await run({ id: 'u1', role: 'ADMIN' })).toHaveBeenCalledWith(expect.any(ForbiddenError));
  });

  it('API key DITOLAK tanpa query user', async () => {
    const next = await run({ id: 'u1', role: 'ADMIN', apiKeyScopes: ['tenant.manage'] });
    expect(next).toHaveBeenCalledWith(expect.any(ForbiddenError));
    expect(findByIdMock).not.toHaveBeenCalled();
  });
});
