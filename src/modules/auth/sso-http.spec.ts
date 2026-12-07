import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * F-P1-11 — `configureSsoHttpClient` mengunci koneksi `openid-client` ke alamat hasil validasi guard. Memakai
 * `openid-client` ASLI dan server HTTP lokal: kalau versi library berubah dan berhenti menghormati opsi `lookup`,
 * spec ini yang gagal. Guard di-mock supaya alamat "tervalidasi" ditentukan deterministik; hostname uji
 * (`*.example.invalid`) tidak bisa di-resolve resolver sistem, jadi koneksi yang berhasil membuktikan socket memakai
 * alamat dari guard.
 */
const mockEnv = { SSO_ALLOW_PRIVATE_ISSUER: false };
const mockResolveSafeAddresses = jest.fn();

jest.mock('../../shared/config/env', () => ({ env: mockEnv }));
jest.mock('../../shared/security/ssrf-guard', () => ({
  resolveSafeAddresses: (host: string) => mockResolveSafeAddresses(host),
  assertSafeIpLiteral: jest.fn(),
}));

jest.setTimeout(30_000);

interface Loaded {
  configureSsoHttpClient: () => void;
  Issuer: typeof import('openid-client').Issuer;
}

/** Muat modul segar: `openid-client` menyimpan default HTTP-nya di state modul (global per proses). */
function load(): Loaded {
  let loaded!: Loaded;
  jest.isolateModules(() => {
    /* eslint-disable @typescript-eslint/no-var-requires */
    loaded = {
      configureSsoHttpClient: require('./sso-http').configureSsoHttpClient,
      Issuer: require('openid-client').Issuer,
    };
    /* eslint-enable @typescript-eslint/no-var-requires */
  });
  return loaded;
}

describe('configureSsoHttpClient (F-P1-11)', () => {
  let server: http.Server;
  let port: number;
  let hits: string[];
  let host: string;
  let seq = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits.push(String(req.url));
      res.setHeader('Content-Type', 'application/json');
      const origin = `http://${req.headers.host}`;
      res.end(
        JSON.stringify({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          jwks_uri: `${origin}/jwks`,
        })
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    hits = [];
    // Hostname unik per test: `http.globalAgent` memakai keep-alive dan mengelompokkan socket per host:port, sehingga
    // socket dari test sebelumnya akan dipakai ulang TANPA connect baru (dan tanpa `lookup`). Di produksi itu aman
    // (socket sudah divalidasi saat dibuat); di test ia menutupi perilaku yang diuji.
    host = `idp${(seq += 1)}.example.invalid`;
    mockEnv.SSO_ALLOW_PRIVATE_ISSUER = false;
    mockResolveSafeAddresses.mockReset().mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
  });

  it('discovery menyambung ke alamat hasil guard (hostname tidak bisa di-resolve sistem) dan guard dipanggil untuk hostname-nya', async () => {
    const { configureSsoHttpClient, Issuer } = load();
    configureSsoHttpClient();

    const issuer = await Issuer.discover(`http://${host}:${port}`);

    expect(hits).toEqual(['/.well-known/openid-configuration']);
    expect(issuer.metadata.token_endpoint).toBe(`http://${host}:${port}/token`);
    expect(mockResolveSafeAddresses).toHaveBeenCalledWith(host);
  });

  it('guard menolak hasil resolusi -> discovery gagal dan server TIDAK menerima request', async () => {
    mockResolveSafeAddresses.mockRejectedValue(
      new Error('URL menunjuk ke alamat IP yang tidak diizinkan')
    );
    const { configureSsoHttpClient, Issuer } = load();
    configureSsoHttpClient();

    await expect(Issuer.discover(`http://${host}:${port}`)).rejects.toThrow('tidak diizinkan');
    expect(hits).toEqual([]);
  });

  it('idempoten: dipanggil berulang tetap bekerja', async () => {
    const { configureSsoHttpClient, Issuer } = load();
    configureSsoHttpClient();
    configureSsoHttpClient();

    await expect(Issuer.discover(`http://${host}:${port}`)).resolves.toBeDefined();
  });

  it('SSO_ALLOW_PRIVATE_ISSUER=true (development): TIDAK dikunci, guard tidak dipanggil', async () => {
    mockEnv.SSO_ALLOW_PRIVATE_ISSUER = true;
    const { configureSsoHttpClient, Issuer } = load();
    configureSsoHttpClient();

    // Resolver sistem yang dipakai: hostname `.invalid` memang tidak bisa di-resolve, tetapi yang dibuktikan di sini
    // adalah guard tidak ikut campur.
    await expect(Issuer.discover(`http://${host}:${port}`)).rejects.toThrow();
    expect(mockResolveSafeAddresses).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });
});
