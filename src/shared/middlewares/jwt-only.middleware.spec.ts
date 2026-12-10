import type { Request, Response } from 'express';
import { requireJwtAuth } from './jwt-only.middleware';
import { ForbiddenError, UnauthorizedError } from '../utils/http-error';
import { API_KEY_JTI_PREFIX } from '../security/api-key-auth';

/** F-P1-12 — penolakan per JENIS autentikasi (API key), bukan per scope. */
const run = (user: Request['user'] | undefined): { next: jest.Mock } => {
  const next = jest.fn();
  requireJwtAuth({ user } as Request, {} as Response, next);
  return { next };
};

describe('requireJwtAuth (F-P1-12)', () => {
  it('sesi JWT -> next()', () => {
    const { next } = run({ id: 'u1', email: 'a@b.c', role: 'USER', jti: 'a-jwt-id', exp: 1 });

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('API key -> 403, apa pun scope-nya (termasuk scope lengkap)', () => {
    const apiKeyUser = {
      id: 'u1',
      email: 'a@b.c',
      role: 'ADMIN' as const,
      jti: `${API_KEY_JTI_PREFIX}key-1`,
      exp: 1,
    };

    expect(() => run({ ...apiKeyUser, apiKeyScopes: ['event.read'] })).toThrow(ForbiddenError);
    expect(() => run({ ...apiKeyUser, apiKeyScopes: [] })).toThrow(ForbiddenError);
    expect(() => run({ ...apiKeyUser, apiKeyScopes: ['api-key.manage', 'user.manage'] })).toThrow(
      'hanya bisa diakses dengan login'
    );
  });

  it('tanpa req.user (dipasang sebelum authMiddleware) -> 401, bukan lolos', () => {
    expect(() => run(undefined)).toThrow(UnauthorizedError);
  });

  it('header Authorization berawalan bfk_ TIDAK dipercaya: yang dibaca hasil autentikasi (req.user.jti)', () => {
    const next = jest.fn();
    requireJwtAuth(
      {
        headers: { authorization: 'Bearer bfk_tempelan' },
        user: { id: 'u1', email: 'a@b.c', role: 'USER', jti: 'a-jwt-id', exp: 1 },
      } as unknown as Request,
      {} as Response,
      next
    );

    expect(next).toHaveBeenCalledTimes(1);
  });
});
