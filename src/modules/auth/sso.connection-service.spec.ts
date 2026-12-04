import { SsoConnectionService } from './sso.service';
import type { SsoConnectionRepository } from './sso.repository';
import type { TenantRepository } from '../tenants/tenant.repository';
import { BadRequestError, NotFoundError } from '../../shared/utils/http-error';
import { assertSafeSsoIssuerUrl } from './sso-issuer-guard';

/** Guard SSRF di-mock: tanpa DNS sungguhan. Perilaku guard diuji di `sso-issuer-guard.spec.ts`. */
jest.mock('./sso-issuer-guard');
const mockedGuardUrl = assertSafeSsoIssuerUrl as jest.Mock;

describe('SsoConnectionService.upsert (temuan S2)', () => {
  let ssoConnectionRepository: jest.Mocked<SsoConnectionRepository>;
  let tenantRepository: jest.Mocked<TenantRepository>;
  let service: SsoConnectionService;

  const input = {
    issuerUrl: 'https://idp.example.com',
    clientId: 'client-abc',
    clientSecret: 'super-secret',
    allowedEmailDomain: 'Acme.com',
    enabled: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    ssoConnectionRepository = {
      upsert: jest.fn(),
      findByTenantId: jest.fn(),
    } as unknown as jest.Mocked<SsoConnectionRepository>;
    tenantRepository = { findBySlug: jest.fn() } as unknown as jest.Mocked<TenantRepository>;
    service = new SsoConnectionService(ssoConnectionRepository, tenantRepository);
    tenantRepository.findBySlug.mockResolvedValue({ id: 'tenant-1', slug: 'acme' } as never);
    ssoConnectionRepository.upsert.mockImplementation(
      async (data) => ({ ...data, id: 'conn-1' }) as never
    );
  });

  it('issuerUrl aman: diperiksa guard, lalu disimpan', async () => {
    const result = await service.upsert('acme', input);

    expect(mockedGuardUrl).toHaveBeenCalledWith('https://idp.example.com');
    expect(ssoConnectionRepository.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', issuerUrl: 'https://idp.example.com' })
    );
    expect(result.issuerUrl).toBe('https://idp.example.com');
    expect(mockedGuardUrl.mock.invocationCallOrder[0] as number).toBeLessThan(
      ssoConnectionRepository.upsert.mock.invocationCallOrder[0] as number
    );
  });

  it('issuerUrl tidak aman: ditolak dan TIDAK ada yang disimpan', async () => {
    mockedGuardUrl.mockRejectedValueOnce(
      new BadRequestError('URL menunjuk ke alamat IP yang tidak diizinkan')
    );

    await expect(
      service.upsert('acme', { ...input, issuerUrl: 'http://10.0.0.5' })
    ).rejects.toThrow('URL menunjuk ke alamat IP yang tidak diizinkan');

    expect(ssoConnectionRepository.upsert).not.toHaveBeenCalled();
  });

  it('tenant tidak ada: 404 lebih dulu, guard tidak dipanggil', async () => {
    tenantRepository.findBySlug.mockResolvedValue(null);

    await expect(service.upsert('tidak-ada', input)).rejects.toThrow(NotFoundError);

    expect(mockedGuardUrl).not.toHaveBeenCalled();
    expect(ssoConnectionRepository.upsert).not.toHaveBeenCalled();
  });
});
