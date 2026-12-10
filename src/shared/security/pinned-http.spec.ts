import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * F-P1-10 — `pinnedPost` mengunci alamat tujuan ke hasil validasi guard. Server HTTP lokal sungguhan dipakai; guard
 * di-mock (`resolveSafeAddresses`/`assertSafeIpLiteral`) supaya kita menentukan alamat "tervalidasi" secara
 * deterministik. Hostname uji (`*.example.invalid`) TIDAK bisa di-resolve resolver sistem, jadi koneksi yang berhasil
 * membuktikan socket memakai alamat dari guard, bukan hasil resolusi kedua.
 */
const mockResolveSafeAddresses = jest.fn();
const mockAssertSafeIpLiteral = jest.fn();

jest.mock('./ssrf-guard', () => ({
  resolveSafeAddresses: (host: string) => mockResolveSafeAddresses(host),
  assertSafeIpLiteral: (ip: string) => mockAssertSafeIpLiteral(ip),
}));

import { pinnedPost } from './pinned-http';

jest.setTimeout(30_000);

interface Seen {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe('pinnedPost (F-P1-10)', () => {
  let server: http.Server;
  let port: number;
  let seen: Seen[];
  let respond: (res: http.ServerResponse) => void;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        respond(res);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    seen = [];
    respond = (res) => {
      res.statusCode = 201;
      res.end('ok');
    };
    mockResolveSafeAddresses.mockReset().mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    mockAssertSafeIpLiteral.mockReset();
  });

  const init = (extra: object = {}) => ({
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Event': 'product.created' },
    body: JSON.stringify({ a: 1 }),
    ...extra,
  });

  it('menyambung ke alamat hasil validasi guard (hostname tidak bisa di-resolve sistem) dan mengirim method/path/header/body', async () => {
    const result = await pinnedPost(
      `http://pinned-only.example.invalid:${port}/hook/x?y=1`,
      init()
    );

    expect(result).toEqual({ status: 201 });
    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe('POST');
    expect(seen[0].url).toBe('/hook/x?y=1');
    expect(seen[0].headers['content-type']).toBe('application/json');
    expect(seen[0].headers['x-webhook-event']).toBe('product.created');
    expect(seen[0].headers['host']).toBe(`pinned-only.example.invalid:${port}`);
    expect(seen[0].headers['content-length']).toBe(String(Buffer.byteLength('{"a":1}')));
    expect(seen[0].body).toBe('{"a":1}');
  });

  it('me-resolve tepat SATU kali per pengiriman (tidak ada resolusi kedua yang bisa dibelokkan)', async () => {
    await pinnedPost(`http://pinned-only.example.invalid:${port}/hook`, init());

    expect(mockResolveSafeAddresses).toHaveBeenCalledTimes(1);
    expect(mockResolveSafeAddresses).toHaveBeenCalledWith('pinned-only.example.invalid');
  });

  it('guard menolak hasil resolusi -> pengiriman gagal dan server TIDAK menerima apa pun', async () => {
    mockResolveSafeAddresses.mockRejectedValue(
      new Error('URL menunjuk ke alamat IP yang tidak diizinkan')
    );

    await expect(pinnedPost(`http://rebind.example.invalid:${port}/hook`, init())).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
    expect(seen).toEqual([]);
  });

  it('status 3xx dikembalikan apa adanya dan redirect TIDAK diikuti', async () => {
    respond = (res) => {
      res.statusCode = 302;
      res.setHeader('Location', `http://127.0.0.1:${port}/redirected`);
      res.end();
    };

    const result = await pinnedPost(`http://pinned-only.example.invalid:${port}/hook`, init());

    expect(result).toEqual({ status: 302 });
    expect(seen.map((s) => s.url)).toEqual(['/hook']);
  });

  it('AbortSignal membatalkan request yang menggantung', async () => {
    respond = () => undefined; // tidak pernah membalas
    const controller = new AbortController();

    const pending = pinnedPost(
      `http://pinned-only.example.invalid:${port}/hook`,
      init({ signal: controller.signal })
    );
    setTimeout(() => controller.abort(), 100);

    await expect(pending).rejects.toThrow();
  });

  it('literal IP diperiksa langsung lewat guard (Node tidak memanggil lookup untuk literal IP)', async () => {
    mockAssertSafeIpLiteral.mockImplementation(() => {
      throw new Error('URL menunjuk ke alamat IP yang tidak diizinkan');
    });

    await expect(pinnedPost(`http://127.0.0.1:${port}/hook`, init())).rejects.toThrow(
      'tidak diizinkan'
    );
    expect(mockAssertSafeIpLiteral).toHaveBeenCalledWith('127.0.0.1');
    expect(seen).toEqual([]);
  });

  it('literal IPv6 bertanda kurung diperiksa tanpa kurungnya', async () => {
    mockAssertSafeIpLiteral.mockImplementation(() => {
      throw new Error('ditolak');
    });

    await expect(pinnedPost(`http://[::1]:${port}/hook`, init())).rejects.toThrow('ditolak');
    expect(mockAssertSafeIpLiteral).toHaveBeenCalledWith('::1');
  });

  it('skema selain http/https ditolak', async () => {
    await expect(pinnedPost('ftp://example.com/hook', init())).rejects.toThrow(
      'Skema URL tidak didukung'
    );
  });
});
