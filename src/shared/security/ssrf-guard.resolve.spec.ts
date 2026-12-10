import dns from 'node:dns';
import { assertSafeIpLiteral, resolveSafeAddresses } from './ssrf-guard';

/** F-P1-10 — `resolveSafeAddresses` / `assertSafeIpLiteral`, dipakai `pinnedPost`. */
jest.mock('node:dns', () => ({
  promises: { lookup: jest.fn() },
}));

const mockedLookup = dns.promises.lookup as jest.Mock;

describe('resolveSafeAddresses', () => {
  afterEach(() => mockedLookup.mockReset());

  it('mengembalikan SEMUA alamat (dengan family) kalau semuanya aman', async () => {
    mockedLookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);

    await expect(resolveSafeAddresses('example.com')).resolves.toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    expect(mockedLookup).toHaveBeenCalledWith('example.com', { all: true });
  });

  it('menolak kalau SATU saja alamat tidak aman', async () => {
    mockedLookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);

    await expect(resolveSafeAddresses('example.com')).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
  });

  it('menolak hasil kosong dan kegagalan resolusi', async () => {
    mockedLookup.mockResolvedValueOnce([]);
    await expect(resolveSafeAddresses('a.example.com')).rejects.toThrow('tidak diizinkan');

    mockedLookup.mockRejectedValueOnce(new Error('ENOTFOUND'));
    await expect(resolveSafeAddresses('b.example.com')).rejects.toThrow(
      'Hostname tidak bisa di-resolve'
    );
  });
});

describe('assertSafeIpLiteral', () => {
  it.each(['127.0.0.1', '10.1.2.3', '100.64.0.1', '::1', 'fd00::1', '64:ff9b::7f00:1'])(
    'menolak %s',
    (ip) => {
      expect(() => assertSafeIpLiteral(ip)).toThrow(
        'URL menunjuk ke alamat IP yang tidak diizinkan'
      );
    }
  );

  it.each(['8.8.8.8', '2606:4700:4700::1111'])('meloloskan %s', (ip) => {
    expect(() => assertSafeIpLiteral(ip)).not.toThrow();
  });
});
