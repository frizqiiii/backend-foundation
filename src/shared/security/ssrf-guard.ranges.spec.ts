import dns from 'node:dns';
import { assertSafeOutboundUrl } from './ssrf-guard';

/**
 * F-P1-07 — rentang alamat yang bisa menjangkau jaringan internal/cloud tetapi sebelumnya lolos guard: CGNAT
 * (100.64.0.0/10, dipakai Tailscale dan sebagian layanan internal cloud), rentang khusus IANA (192.0.0.0/24, benchmarking
 * 198.18.0.0/15; blok dokumentasi sengaja dibiarkan), serta IPv6 yang MEMBUNGKUS IPv4 (NAT64 64:ff9b::/96, 6to4 2002::/16, IPv4-compatible
 * ::a.b.c.d), site-local fec0::/10 dan multicast ff00::/8.
 *
 * Alamat dilewatkan lewat hasil DNS (yang di-mock) supaya IPv6 bisa diuji; literal IPv4 diuji langsung.
 */
jest.mock('node:dns', () => ({
  promises: { lookup: jest.fn() },
}));

const mockedLookup = dns.promises.lookup as jest.Mock;

const BLOCKED_V4 = [
  '100.64.0.1',
  '100.100.100.200',
  '100.127.255.254',
  '192.0.0.1',
  '198.18.0.1',
  '198.19.255.254',
];

const ALLOWED_V4 = [
  '203.0.113.10',
  '192.0.2.10',
  '100.63.255.255',
  '100.128.0.1',
  '198.17.255.255',
  '198.20.0.1',
  '8.8.8.8',
];

const BLOCKED_V6 = [
  '64:ff9b::7f00:1', // NAT64 -> 127.0.0.1
  '64:ff9b::a9fe:a9fe', // NAT64 -> 169.254.169.254
  '2002:7f00:1::', // 6to4 -> 127.0.0.1
  '2002:a9fe:a9fe::1', // 6to4 -> 169.254.169.254
  '::7f00:1', // IPv4-compatible -> 127.0.0.1
  '::a9fe:a9fe', // IPv4-compatible -> 169.254.169.254
  '::ffff:7f00:1', // IPv4-mapped bentuk hex
  '::ffff:a9fe:a9fe',
  '::ffff:100.64.0.1', // mapped + rentang baru
  'fec0::1', // site-local
  'ff02::1', // multicast
  'fe80::1',
  'fd00::1',
  '::1',
];

describe('ssrf-guard — rentang tambahan (F-P1-07)', () => {
  afterEach(() => {
    mockedLookup.mockReset();
  });

  it.each(BLOCKED_V4)('literal IPv4 %s ditolak', async (ip) => {
    await expect(assertSafeOutboundUrl(`http://${ip}/hook`)).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
  });

  it.each(BLOCKED_V4)('domain yang resolve ke %s ditolak', async (ip) => {
    mockedLookup.mockResolvedValue([{ address: ip, family: 4 }]);
    await expect(assertSafeOutboundUrl('https://x.example.com/hook')).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
  });

  it.each(BLOCKED_V6)('domain yang resolve ke IPv6 %s ditolak', async (ip) => {
    mockedLookup.mockResolvedValue([{ address: ip, family: 6 }]);
    await expect(assertSafeOutboundUrl('https://x.example.com/hook')).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
  });

  it('satu alamat buruk di antara alamat publik tetap menolak', async () => {
    mockedLookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '64:ff9b::7f00:1', family: 6 },
    ]);
    await expect(assertSafeOutboundUrl('https://x.example.com/hook')).rejects.toThrow(
      'URL menunjuk ke alamat IP yang tidak diizinkan'
    );
  });

  it.each(ALLOWED_V4)(
    'IPv4 %s (di tepi rentang, atau blok dokumentasi yang sengaja tidak diblokir) tetap diizinkan',
    async (ip) => {
      await expect(assertSafeOutboundUrl(`http://${ip}/hook`)).resolves.toBeUndefined();
    }
  );

  it.each(['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8'])(
    'IPv6 publik %s tetap diizinkan',
    async (ip) => {
      mockedLookup.mockResolvedValue([{ address: ip, family: 6 }]);
      await expect(assertSafeOutboundUrl('https://x.example.com/hook')).resolves.toBeUndefined();
    }
  );
});
