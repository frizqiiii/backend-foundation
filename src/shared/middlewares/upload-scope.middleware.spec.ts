import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/http-error';
import { runWithTenantContext } from '../tenant/tenant-context';

const findUserByIdMock = jest.fn();
const findUserIncludingDeletedMock = jest.fn();
const findUploadByIdMock = jest.fn();

jest.mock('../config/database', () => ({ prisma: {} }));
jest.mock('../../modules/users/user.repository', () => ({
  UserRepository: jest.fn().mockImplementation(() => ({
    findById: findUserByIdMock,
    findByIdIncludingDeleted: findUserIncludingDeletedMock,
  })),
}));
jest.mock('../../modules/upload/upload.repository', () => ({
  UploadRepository: jest.fn().mockImplementation(() => ({ findById: findUploadByIdMock })),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { requireUploadInModeratorScope } = require('./upload-scope.middleware');

const ADMIN = { id: 'admin-1', role: 'ADMIN' };

const reqOf = (user?: Record<string, unknown>): Request =>
  ({ user, params: { id: 'file-1' } }) as unknown as Request;

async function run(tenantId: string | null, user?: Record<string, unknown>): Promise<jest.Mock> {
  const next = jest.fn();
  await runWithTenantContext({ tenantId, tenantSlug: tenantId, db: null }, () =>
    requireUploadInModeratorScope(reqOf(user), {} as Response, next as NextFunction)
  );
  return next;
}

describe('requireUploadInModeratorScope (F-P1-04)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findUploadByIdMock.mockResolvedValue({ id: 'file-1', userId: 'owner-1' });
  });

  it('tanpa req.user: UnauthorizedError', async () => {
    expect(await run(null, undefined)).toHaveBeenCalledWith(expect.any(UnauthorizedError));
  });

  it('file tidak ada: lolos (service memberi 404-nya sendiri)', async () => {
    findUploadByIdMock.mockResolvedValue(null);
    expect(await run('tenant-1', ADMIN)).toHaveBeenCalledWith();
  });

  it('pemilik file: lolos tanpa query user (jalur pemilik tidak berubah)', async () => {
    findUploadByIdMock.mockResolvedValue({ id: 'file-1', userId: 'admin-1' });
    const next = await run(null, ADMIN);
    expect(next).toHaveBeenCalledWith();
    expect(findUserByIdMock).not.toHaveBeenCalled();
    expect(findUserIncludingDeletedMock).not.toHaveBeenCalled();
  });

  it('non-pemilik TANPA upload.moderate: lolos (penolakan tetap dari service, pesan lama)', async () => {
    const next = await run(null, { id: 'user-9', role: 'USER' });
    expect(next).toHaveBeenCalledWith();
    expect(findUploadByIdMock).not.toHaveBeenCalled(); // tanpa query tambahan untuk user biasa
    expect(findUserByIdMock).not.toHaveBeenCalled();
  });

  describe('mode tenant (moderator non-pemilik)', () => {
    it('pemilik file di tenant yang sama: lolos', async () => {
      findUserIncludingDeletedMock.mockResolvedValue({ id: 'owner-1', tenantId: 'tenant-1' });
      expect(await run('tenant-1', ADMIN)).toHaveBeenCalledWith();
      expect(findUserIncludingDeletedMock).toHaveBeenCalledWith('owner-1');
    });

    it('pemilik file di tenant LAIN: NotFoundError (bukan Forbidden)', async () => {
      findUserIncludingDeletedMock.mockResolvedValue({ id: 'owner-1', tenantId: 'tenant-2' });
      expect(await run('tenant-1', ADMIN)).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('pemilik file admin platform (tenantId null): NotFoundError', async () => {
      findUserIncludingDeletedMock.mockResolvedValue({ id: 'owner-1', tenantId: null });
      expect(await run('tenant-1', ADMIN)).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('pemilik file sudah tidak ada: NotFoundError (fail-closed)', async () => {
      findUserIncludingDeletedMock.mockResolvedValue(null);
      expect(await run('tenant-1', ADMIN)).toHaveBeenCalledWith(expect.any(NotFoundError));
    });
  });

  describe('mode platform (tanpa header, moderator non-pemilik)', () => {
    it('ADMIN tanpa tenant: lolos', async () => {
      findUserByIdMock.mockResolvedValue({ id: 'admin-1', role: 'ADMIN', tenantId: null });
      expect(await run(null, ADMIN)).toHaveBeenCalledWith();
    });

    it('ADMIN terikat tenant: ForbiddenError (tidak bisa naik ke mode platform dengan menghilangkan header)', async () => {
      findUserByIdMock.mockResolvedValue({ id: 'admin-1', role: 'ADMIN', tenantId: 'tenant-1' });
      expect(await run(null, ADMIN)).toHaveBeenCalledWith(expect.any(ForbiddenError));
    });

    it('role di database bukan ADMIN: ForbiddenError (database yang menentukan)', async () => {
      findUserByIdMock.mockResolvedValue({ id: 'admin-1', role: 'USER', tenantId: null });
      expect(await run(null, ADMIN)).toHaveBeenCalledWith(expect.any(ForbiddenError));
    });

    it('requester sudah tidak ada: ForbiddenError', async () => {
      findUserByIdMock.mockResolvedValue(null);
      expect(await run(null, ADMIN)).toHaveBeenCalledWith(expect.any(ForbiddenError));
    });

    it('API key: ForbiddenError tanpa query user (key bisa terikat tenant)', async () => {
      const next = await run(null, { ...ADMIN, apiKeyScopes: ['upload.create'] });
      expect(next).toHaveBeenCalledWith(expect.any(ForbiddenError));
      expect(findUserByIdMock).not.toHaveBeenCalled();
    });
  });

  it('error database diteruskan ke next (fail-closed)', async () => {
    const boom = new Error('db down');
    findUploadByIdMock.mockRejectedValue(boom);
    expect(await run('tenant-1', ADMIN)).toHaveBeenCalledWith(boom);
  });
});
