import type { Request, Response } from 'express';
import { SsoAdminController, SsoController } from './sso.controller';
import type { SsoConnectionService, SsoService } from './sso.service';
import { NotFoundError, UnauthorizedError } from '../../shared/utils/http-error';
import { ssoBindingCookieName } from './sso-browser-binding';

function createMockResponse(): Response {
  const res = {} as Response;
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.redirect = jest.fn().mockReturnValue(res);
  res.cookie = jest.fn().mockReturnValue(res);
  res.clearCookie = jest.fn().mockReturnValue(res);
  return res;
}

function createMockRequest(overrides: Record<string, unknown> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    headers: {},
    ...overrides,
  } as unknown as Request;
}

describe('SsoAdminController', () => {
  let ssoConnectionService: jest.Mocked<SsoConnectionService>;
  let controller: SsoAdminController;

  const publicConnection = {
    tenantId: 'tenant-1',
    issuerUrl: 'https://idp.example.com',
    clientId: 'client-abc',
    allowedEmailDomain: 'acme.com',
    enabled: true,
  };

  beforeEach(() => {
    ssoConnectionService = {
      upsert: jest.fn(),
      get: jest.fn(),
    } as unknown as jest.Mocked<SsoConnectionService>;
    controller = new SsoAdminController(ssoConnectionService);
  });

  it('upsert — memvalidasi body & meneruskan ke service, TIDAK PERNAH mengembalikan clientSecret dalam bentuk apa pun', async () => {
    ssoConnectionService.upsert.mockResolvedValue(publicConnection);
    const req = createMockRequest({
      params: { tenantSlug: 'acme' },
      body: {
        issuerUrl: 'https://idp.example.com',
        clientId: 'client-abc',
        clientSecret: 'rahasia-banget',
        allowedEmailDomain: 'acme.com',
      },
    });
    const res = createMockResponse();

    await controller.upsert(req, res);

    expect(ssoConnectionService.upsert).toHaveBeenCalledWith(
      'acme',
      expect.objectContaining({ clientSecret: 'rahasia-banget' })
    );
    const jsonCall = (res.json as jest.Mock).mock.calls[0][0];
    expect(jsonCall.data).toEqual(publicConnection);
    expect(JSON.stringify(jsonCall)).not.toContain('rahasia-banget');
  });

  it('get — melempar NotFoundError kalau tenant belum punya konfigurasi SSO', async () => {
    ssoConnectionService.get.mockResolvedValue(null);
    const req = createMockRequest({ params: { tenantSlug: 'acme' } });
    const res = createMockResponse();

    await expect(controller.get(req, res)).rejects.toThrow(NotFoundError);
  });

  it('get — mengembalikan konfigurasi kalau ada', async () => {
    ssoConnectionService.get.mockResolvedValue(publicConnection);
    const req = createMockRequest({ params: { tenantSlug: 'acme' } });
    const res = createMockResponse();

    await controller.get(req, res);

    expect(res.json).toHaveBeenCalled();
  });
});

describe('SsoController', () => {
  let ssoService: jest.Mocked<SsoService>;
  let controller: SsoController;

  beforeEach(() => {
    ssoService = {
      buildAuthorizationUrl: jest.fn(),
      handleCallback: jest.fn(),
      consume: jest.fn(),
    } as unknown as jest.Mocked<SsoService>;
    controller = new SsoController(ssoService);
  });

  it('login — redirect browser langsung ke authorization URL dari service (bukan JSON)', async () => {
    ssoService.buildAuthorizationUrl.mockResolvedValue({
      url: 'https://idp.example.com/authorize?x=1',
      state: 'st',
      bindingToken: 'pengikat-mentah',
    });
    const req = createMockRequest({ params: { tenantSlug: 'acme' } });
    const res = createMockResponse();

    await controller.login(req, res);

    expect(res.redirect).toHaveBeenCalledWith('https://idp.example.com/authorize?x=1');
  });

  it('login — temuan S1: menyetel cookie pengikat (nama dari state, HttpOnly, SameSite=Lax, path SSO, 300 detik) SEBELUM redirect', async () => {
    ssoService.buildAuthorizationUrl.mockResolvedValue({
      url: 'https://idp.example.com/authorize?x=1',
      state: 'st',
      bindingToken: 'pengikat-mentah',
    });
    const res = createMockResponse();

    await controller.login(createMockRequest({ params: { tenantSlug: 'acme' } }), res);

    expect(res.cookie).toHaveBeenCalledWith(ssoBindingCookieName('st'), 'pengikat-mentah', {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/api/v1/auth/sso',
      maxAge: 300_000,
    });
    const cookieOrder = (res.cookie as jest.Mock).mock.invocationCallOrder[0] as number;
    const redirectOrder = (res.redirect as jest.Mock).mock.invocationCallOrder[0] as number;
    expect(cookieOrder).toBeLessThan(redirectOrder);
  });

  it('callback — redirect ke SSO_FRONTEND_CALLBACK_URL dengan ?code=<kode tukar>, TIDAK PERNAH mengembalikan token langsung di URL', async () => {
    ssoService.handleCallback.mockResolvedValue('exchange-code-xyz');
    const req = createMockRequest({
      params: { tenantSlug: 'acme' },
      query: { code: 'idp-code', state: 'st' },
    });
    const res = createMockResponse();

    await controller.callback(req, res);

    const redirectedUrl = (res.redirect as jest.Mock).mock.calls[0][0] as string;
    expect(redirectedUrl).toBe('http://localhost:5173/sso/callback?code=exchange-code-xyz');
  });

  it('callback — temuan S1: meneruskan cookie pengikat milik state INI ke service dan menghapus cookie itu', async () => {
    ssoService.handleCallback.mockResolvedValue('exchange-code-xyz');
    const name = ssoBindingCookieName('st');
    const req = createMockRequest({
      params: { tenantSlug: 'acme' },
      query: { code: 'idp-code', state: 'st' },
      headers: {
        cookie: `${ssoBindingCookieName('state-lain')}=milik-login-lain; ${name}=pengikat-mentah`,
      },
    });
    const res = createMockResponse();

    await controller.callback(req, res);

    expect(ssoService.handleCallback).toHaveBeenCalledWith(
      'acme',
      { code: 'idp-code', state: 'st' },
      'pengikat-mentah'
    );
    expect(res.clearCookie).toHaveBeenCalledWith(name, {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/api/v1/auth/sso',
    });
  });

  it('callback — temuan S1: tanpa cookie, service menerima undefined; cookie tetap dihapus walau service menolak', async () => {
    ssoService.handleCallback.mockRejectedValue(new UnauthorizedError('ditolak'));
    const req = createMockRequest({
      params: { tenantSlug: 'acme' },
      query: { code: 'idp-code', state: 'st' },
    });
    const res = createMockResponse();

    await expect(controller.callback(req, res)).rejects.toThrow('ditolak');

    expect(ssoService.handleCallback).toHaveBeenCalledWith(
      'acme',
      { code: 'idp-code', state: 'st' },
      undefined
    );
    expect(res.clearCookie).toHaveBeenCalledWith(ssoBindingCookieName('st'), expect.any(Object));
  });

  it('consume — memvalidasi body & meneruskan code ke service', async () => {
    const authResponse = {
      accessToken: 'a',
      refreshToken: 'b',
      user: { id: 'u1', email: 'x@acme.com', name: 'X', createdAt: new Date() },
    };
    ssoService.consume.mockResolvedValue(authResponse);
    const req = createMockRequest({ body: { code: 'kode-tukar' } });
    const res = createMockResponse();

    await controller.consume(req, res);

    expect(ssoService.consume).toHaveBeenCalledWith('kode-tukar');
    expect(res.json).toHaveBeenCalled();
  });
});

/**
 * Temuan S1 — header `Set-Cookie`/`Cookie` SUNGGUHAN lewat Express asli (bukan mock `res`): memastikan
 * atribut yang benar-benar dikirim ke browser, dan bahwa `clearCookie` memakai Path yang sama dengan saat
 * cookie disetel (Path berbeda = browser tidak menghapusnya).
 */
describe('SsoController — cookie pengikat lewat Express asli (temuan S1)', () => {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const express = require('express') as typeof import('express');
  const request = require('supertest') as typeof import('supertest');
  /* eslint-enable @typescript-eslint/no-var-requires */

  function buildApp(ssoService: jest.Mocked<SsoService>) {
    const controller = new SsoController(ssoService);
    const app = express();
    const wrap =
      (fn: (req: Request, res: Response) => Promise<void>) =>
      (req: Request, res: Response, next: (err?: unknown) => void) => {
        fn(req, res).catch(next);
      };
    app.get('/api/v1/auth/sso/:tenantSlug/login', wrap(controller.login));
    app.get('/api/v1/auth/sso/:tenantSlug/callback', wrap(controller.callback));
    app.use((_err: unknown, _req: Request, res: Response, _next: unknown) => {
      res.status(401).json({ success: false });
    });
    return app;
  }

  it('login mengirim Set-Cookie pengikat; callback membacanya dari header Cookie lalu menghapusnya dengan Path yang sama', async () => {
    const ssoService = {
      buildAuthorizationUrl: jest.fn().mockResolvedValue({
        url: 'https://idp.example.com/authorize?x=1',
        state: 'st',
        bindingToken: 'pengikat-mentah_-',
      }),
      handleCallback: jest.fn().mockResolvedValue('exchange-code-xyz'),
    } as unknown as jest.Mocked<SsoService>;
    const app = buildApp(ssoService);
    const name = ssoBindingCookieName('st');

    const login = await request(app).get('/api/v1/auth/sso/acme/login');
    expect(login.status).toBe(302);
    const setCookie = login.headers['set-cookie'] as unknown as string[];
    expect(setCookie).toHaveLength(1);
    expect(setCookie[0]).toMatch(new RegExp(`^${name}=pengikat-mentah_-; `));
    expect(setCookie[0]).toContain('Max-Age=300;');
    expect(setCookie[0]).toContain('Path=/api/v1/auth/sso;');
    expect(setCookie[0]).toContain('HttpOnly');
    expect(setCookie[0]).toContain('SameSite=Lax');
    expect(setCookie[0]).not.toContain('Secure');

    const callback = await request(app)
      .get('/api/v1/auth/sso/acme/callback?code=c&state=st')
      .set('Cookie', `${name}=pengikat-mentah_-`);
    expect(callback.status).toBe(302);
    expect(ssoService.handleCallback).toHaveBeenCalledWith(
      'acme',
      { code: 'c', state: 'st' },
      'pengikat-mentah_-'
    );
    const cleared = (callback.headers['set-cookie'] as unknown as string[])[0];
    expect(cleared).toMatch(new RegExp(`^${name}=; `));
    expect(cleared).toContain('Path=/api/v1/auth/sso;');
    expect(cleared).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  });

  it('callback yang ditolak service tetap mengirim Set-Cookie penghapus', async () => {
    const ssoService = {
      handleCallback: jest.fn().mockRejectedValue(new UnauthorizedError('ditolak')),
    } as unknown as jest.Mocked<SsoService>;
    const app = buildApp(ssoService);

    const callback = await request(app).get('/api/v1/auth/sso/acme/callback?code=c&state=st');

    expect(callback.status).toBe(401);
    const cleared = (callback.headers['set-cookie'] as unknown as string[])[0];
    expect(cleared).toMatch(new RegExp(`^${ssoBindingCookieName('st')}=; `));
  });
});
