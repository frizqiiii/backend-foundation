import type { Request, Response } from 'express';
import { requireApiKeyScope } from './api-key-scope.middleware';
import { ForbiddenError, UnauthorizedError } from '../utils/http-error';

const res = {} as Response;
const reqWith = (user: unknown): Request => ({ user }) as unknown as Request;

describe('requireApiKeyScope (F-P1-13)', () => {
  it('tanpa req.user -> UnauthorizedError', () => {
    expect(() => requireApiKeyScope('webhook.manage')(reqWith(undefined), res, jest.fn())).toThrow(
      UnauthorizedError
    );
  });

  it('sesi JWT (tanpa apiKeyScopes) lolos tanpa memeriksa scope', () => {
    const next = jest.fn();
    requireApiKeyScope('webhook.manage')(reqWith({ id: 'u', role: 'USER' }), res, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('API key dengan scope yang tepat lolos', () => {
    const next = jest.fn();
    requireApiKeyScope('webhook.manage')(
      reqWith({ id: 'u', role: 'USER', apiKeyScopes: ['webhook.manage'] }),
      res,
      next
    );
    expect(next).toHaveBeenCalledWith();
  });

  it('API key tanpa scope itu -> ForbiddenError menyebut scope; scope kosong juga ditolak', () => {
    const run = (scopes: string[]): void =>
      requireApiKeyScope('event.delete')(
        reqWith({ id: 'u', role: 'ADMIN', apiKeyScopes: scopes }),
        res,
        jest.fn()
      );
    expect(() => run(['event.read'])).toThrow(ForbiddenError);
    expect(() => run(['event.read'])).toThrow('event.delete');
    expect(() => run([])).toThrow(ForbiddenError);
  });
});
