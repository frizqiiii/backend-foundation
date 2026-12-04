import { assertSafeOutboundUrl } from '../../shared/security/ssrf-guard';
import { BadRequestError } from '../../shared/utils/http-error';
import { assertSafeSsoIssuerUrl, assertSafeSsoMetadata } from './sso-issuer-guard';

/**
 * Guard SSRF `ssrf-guard` di-mock (perilakunya diuji di `ssrf-guard.spec.ts`) — di sini yang diuji adalah APA yang
 * diperiksa: `issuerUrl` dan HANYA endpoint yang diakses server. Tidak ada lookup DNS sungguhan.
 */
jest.mock('../../shared/security/ssrf-guard', () => ({ assertSafeOutboundUrl: jest.fn() }));
const mockEnv = { SSO_ALLOW_PRIVATE_ISSUER: false };
jest.mock('../../shared/config/env', () => ({
  get env() {
    return mockEnv;
  },
}));

const mockedAssert = assertSafeOutboundUrl as jest.Mock;

describe('sso-issuer-guard (temuan S2)', () => {
  beforeEach(() => {
    mockedAssert.mockReset().mockResolvedValue(undefined);
    mockEnv.SSO_ALLOW_PRIVATE_ISSUER = false;
  });

  describe('assertSafeSsoIssuerUrl', () => {
    it('memeriksa issuerUrl dengan guard SSRF', async () => {
      await assertSafeSsoIssuerUrl('https://idp.example.com');
      expect(mockedAssert).toHaveBeenCalledTimes(1);
      expect(mockedAssert).toHaveBeenCalledWith('https://idp.example.com');
    });

    it('meneruskan penolakan guard (host/IP internal) apa adanya', async () => {
      mockedAssert.mockRejectedValue(
        new BadRequestError('URL menunjuk ke alamat IP yang tidak diizinkan')
      );
      await expect(assertSafeSsoIssuerUrl('http://169.254.169.254')).rejects.toThrow(
        'URL menunjuk ke alamat IP yang tidak diizinkan'
      );
    });

    it('SSO_ALLOW_PRIVATE_ISSUER=true: melewati guard sepenuhnya (IdP lokal di development)', async () => {
      mockEnv.SSO_ALLOW_PRIVATE_ISSUER = true;
      await assertSafeSsoIssuerUrl('http://localhost:8080/realms/dev');
      expect(mockedAssert).not.toHaveBeenCalled();
    });
  });

  describe('assertSafeSsoMetadata', () => {
    const metadata = {
      issuer: 'https://idp.example.com',
      authorization_endpoint: 'https://idp.example.com/authorize',
      end_session_endpoint: 'https://idp.example.com/logout',
      token_endpoint: 'https://idp.example.com/token',
      jwks_uri: 'https://idp.example.com/jwks',
      userinfo_endpoint: 'https://idp.example.com/userinfo',
    };

    it('memeriksa HANYA endpoint yang diakses server: token, jwks, userinfo', async () => {
      await assertSafeSsoMetadata(metadata);
      expect(mockedAssert.mock.calls.map((c) => c[0])).toEqual([
        'https://idp.example.com/token',
        'https://idp.example.com/jwks',
        'https://idp.example.com/userinfo',
      ]);
    });

    it('menolak kalau SALAH SATU endpoint server tidak aman (mis. jwks_uri ke IP internal)', async () => {
      mockedAssert.mockImplementation(async (url: string) => {
        if (url === 'http://10.0.0.5/jwks') {
          throw new BadRequestError('URL menunjuk ke alamat IP yang tidak diizinkan');
        }
      });
      await expect(
        assertSafeSsoMetadata({ ...metadata, jwks_uri: 'http://10.0.0.5/jwks' })
      ).rejects.toThrow('URL menunjuk ke alamat IP yang tidak diizinkan');
    });

    it('mengabaikan field yang tidak ada, kosong, atau bukan string', async () => {
      await assertSafeSsoMetadata({ token_endpoint: '', jwks_uri: 42, userinfo_endpoint: null });
      expect(mockedAssert).not.toHaveBeenCalled();
    });

    it('metadata undefined: tidak memeriksa apa pun dan tidak error', async () => {
      await expect(assertSafeSsoMetadata(undefined)).resolves.toBeUndefined();
      expect(mockedAssert).not.toHaveBeenCalled();
    });

    it('SSO_ALLOW_PRIVATE_ISSUER=true: melewati pemeriksaan endpoint', async () => {
      mockEnv.SSO_ALLOW_PRIVATE_ISSUER = true;
      await assertSafeSsoMetadata(metadata);
      expect(mockedAssert).not.toHaveBeenCalled();
    });
  });
});
