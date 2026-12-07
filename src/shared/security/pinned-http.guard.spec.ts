import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { pinnedPost } from './pinned-http';

/**
 * F-P1-10 — `pinnedPost` + guard ASLI (hanya DNS yang di-mock): domain yang resolve ke alamat privat/loopback atau
 * literal IP internal ditolak SEBELUM ada koneksi.
 */
jest.mock('node:dns', () => ({
  promises: { lookup: jest.fn() },
}));

const mockedLookup = dns.promises.lookup as jest.Mock;

jest.setTimeout(30_000);

describe('pinnedPost dengan guard asli (F-P1-10)', () => {
  let server: http.Server;
  let port: number;
  let hits: number;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      hits += 1;
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    hits = 0;
    mockedLookup.mockReset();
  });

  const init = { headers: { 'Content-Type': 'application/json' }, body: '{}' };

  it.each(['127.0.0.1', '169.254.169.254', '10.0.0.5', '100.64.0.1', '64:ff9b::7f00:1'])(
    'domain yang resolve ke %s ditolak dan server tidak menerima request',
    async (address) => {
      mockedLookup.mockResolvedValue([{ address, family: address.includes(':') ? 6 : 4 }]);

      await expect(pinnedPost(`http://evil.example.test:${port}/hook`, init)).rejects.toThrow(
        'URL menunjuk ke alamat IP yang tidak diizinkan'
      );
      expect(hits).toBe(0);
    }
  );

  it.each([
    `http://127.0.0.1:PORT/hook`,
    `http://[::1]:PORT/hook`,
    'http://169.254.169.254/latest',
  ])('literal IP internal %s ditolak', async (template) => {
    await expect(pinnedPost(template.replace('PORT', String(port)), init)).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
    expect(hits).toBe(0);
  });

  it('hostname yang gagal di-resolve ditolak', async () => {
    mockedLookup.mockRejectedValue(new Error('ENOTFOUND'));

    await expect(pinnedPost(`http://nope.example.test:${port}/hook`, init)).rejects.toThrow(
      'Hostname tidak bisa di-resolve'
    );
    expect(hits).toBe(0);
  });
});
