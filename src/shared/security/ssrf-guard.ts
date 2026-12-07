import dns from 'node:dns';
import { isIP } from 'node:net';
import { BadRequestError } from '../utils/http-error';

const dnsLookup = dns.promises.lookup;

/**
 * SSRF Guard — dipakai untuk URL manapun yang berasal dari input user
 * dan akan dipanggil SENDIRI oleh server (bukan diteruskan ke browser
 * client), yaitu webhook endpoint (`WebhookService.register`,
 * `processWebhookDeliveryJob`). Tanpa ini, user terautentikasi bisa
 * mendaftarkan webhook yang menunjuk ke service internal atau cloud
 * metadata endpoint (`169.254.169.254`), dan worker aplikasi ini akan
 * memanggilnya atas nama sendiri — SSRF klasik (OWASP A10:2021 /
 * CWE-918).
 *
 * Dipanggil di DUA titik yang sengaja terpisah:
 * 1. `WebhookService.register` — menolak URL berbahaya sedini
 *    mungkin, sebelum tersimpan ke database.
 * 2. `processWebhookDeliveryJob` — dicek ULANG tepat sebelum request
 *    terkirim, karena resolusi DNS bisa berbeda antara waktu registrasi
 *    dan waktu pengiriman. Pengecekan ulang ini SAJA belum cukup menutup
 *    DNS rebinding: masih ada jeda antara pengecekan dan koneksi, tempat
 *    klien HTTP me-resolve sendiri. Untuk webhook, jeda itu ditutup oleh
 *    `pinned-http.ts` (F-P1-10), yang menyambung ke alamat hasil
 *    `resolveSafeAddresses` yang sama. Jalur lain yang memakai guard ini
 *    lalu `fetch` (mis. SSO issuer) masih punya jeda tersebut.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

// Hostname yang JELAS menunjuk ke mesin lokal, ditolak tanpa perlu
// resolusi DNS — pemeriksaan murah sebagai lapisan pertama sebelum
// pemeriksaan IP (lookup) yang lebih mahal di bawah.
const BLOCKED_HOSTNAME_SUFFIXES = ['.local', '.internal', '.localhost'];
const BLOCKED_HOSTNAMES = new Set(['localhost']);

/**
 * Cek apakah sebuah alamat IPv4 (string) berada di range privat/
 * reserved/link-local — termasuk `169.254.169.254` (AWS/GCP/Azure
 * cloud metadata endpoint, target SSRF paling umum untuk mencuri
 * credential IAM instance).
 *
 * F-P1-07: ditambah rentang yang bukan "publik" tetapi sebelumnya lolos — CGNAT `100.64.0.0/10` (dipakai Tailscale dan
 * jaringan internal sebagian cloud), `192.0.0.0/24` (IETF) dan benchmarking `198.18.0.0/15`. Blok dokumentasi (TEST-NET, 2001:db8::/32) SENGAJA tidak
 * diblokir: tidak ter-route di internet, dan sering dipakai sebagai contoh "IP publik" di test/dev pengguna.
 */
function isPrivateOrReservedIPv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true; // format tidak dikenali — tolak, bukan diloloskan diam-diam
  }
  const [a, b, c] = octets;

  if (a === 127) return true; // loopback (127.0.0.0/8)
  if (a === 10) return true; // private (10.0.0.0/8)
  if (a === 172 && b >= 16 && b <= 31) return true; // private (172.16.0.0/12)
  if (a === 192 && b === 168) return true; // private (192.168.0.0/16)
  if (a === 169 && b === 254) return true; // link-local + cloud metadata (169.254.0.0/16)
  if (a === 0) return true; // "this network" (0.0.0.0/8)
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT (100.64.0.0/10)
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments (192.0.0.0/24)
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking (198.18.0.0/15)
  if (a >= 224) return true; // multicast (224.0.0.0/4) + reserved (240.0.0.0/4)

  return false;
}

/**
 * Urai alamat IPv6 menjadi 8 grup 16-bit (menangani `::`, dan ekor IPv4 bertitik seperti `::ffff:1.2.3.4`). Mengembalikan
 * `null` kalau formatnya tidak dikenali — pemanggil memperlakukannya sebagai terlarang.
 */
function parseIPv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);

  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    if (isIP(tail) !== 4) return null;
    const [a, b, c, d] = tail.split('.').map(Number);
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
    return groups.some(Number.isNaN) ? null : groups;
  };
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  if (!head || !rest) return null;

  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - rest.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
}

const groupsToIPv4 = (hi: number, lo: number): string =>
  `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;

/**
 * Padanan IPv6 dari fungsi di atas — loopback/unspecified, unique local (`fc00::/7`), link-local (`fe80::/10`) dan
 * multicast (`ff00::/8`).
 *
 * F-P1-07: alamat IPv6 yang MEMBUNGKUS IPv4 harus dinilai dari IPv4 di dalamnya, atau ditolak seluruhnya bila IPv4
 * di dalamnya tidak bisa dipastikan aman: IPv4-mapped `::ffff:a.b.c.d` (dinilai dari IPv4-nya), NAT64 `64:ff9b::/96`
 * dan `64:ff9b:1::/48`, 6to4 `2002::/16`, Teredo `2001::/32`, serta IPv4-compatible `::/96` — semuanya ditolak, karena
 * gateway NAT64/6to4 di jaringan target bisa meneruskannya ke IPv4 internal. Ditambah site-local `fec0::/10`.
 */
function isPrivateOrReservedIPv6(ip: string): boolean {
  const g = parseIPv6Groups(ip);
  if (!g) return true; // format tidak dikenali — tolak

  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  const upperFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;

  if (upperFiveZero && g5 === 0xffff) return isPrivateOrReservedIPv4(groupsToIPv4(g6, g7)); // ::ffff:0:0/96
  if (upperFiveZero && g5 === 0) return true; // ::/96 — unspecified, loopback, IPv4-compatible
  if (g0 === 0x64 && g1 === 0xff9b) return true; // NAT64 64:ff9b::/96 dan 64:ff9b:1::/48
  if (g0 === 0x2002) return true; // 6to4 (2002::/16)
  if (g0 === 0x2001 && g1 === 0) return true; // Teredo (2001::/32)
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 (unique local)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 (site-local, usang)
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)

  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  return isIP(ip) === 6 ? isPrivateOrReservedIPv6(ip) : isPrivateOrReservedIPv4(ip);
}

/** Tolak literal IP (v4/v6) yang privat/reserved. Dipakai untuk URL yang hostname-nya sudah berupa IP. */
export function assertSafeIpLiteral(ip: string): void {
  if (isPrivateOrReservedIp(ip)) {
    throw new BadRequestError('URL menunjuk ke alamat IP yang tidak diizinkan');
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/**
 * Resolve `hostname` dan kembalikan HANYA kalau SEMUA alamatnya aman. Hasil inilah yang harus dipakai untuk
 * menyambung (lihat `pinned-http.ts`): memeriksa satu hasil DNS lalu membiarkan klien HTTP me-resolve lagi sendiri
 * membuka celah DNS rebinding (TOCTOU) — jawaban kedua bisa berupa `127.0.0.1` atau `169.254.169.254`.
 */
export async function resolveSafeAddresses(hostname: string): Promise<ResolvedAddress[]> {
  let addresses: Array<{ address: string; family?: number }>;
  try {
    addresses = await dnsLookup(hostname, { all: true });
  } catch {
    throw new BadRequestError('Hostname tidak bisa di-resolve');
  }

  if (addresses.length === 0 || addresses.some((a) => isPrivateOrReservedIp(a.address))) {
    throw new BadRequestError('URL menunjuk ke alamat IP yang tidak diizinkan');
  }
  return addresses.map((a) => ({
    address: a.address,
    family: isIP(a.address) === 6 ? 6 : 4,
  }));
}

/**
 * Validasi utama — lempar `BadRequestError` (bukan diam-diam
 * meloloskan) kalau URL memakai skema selain http(s), hostname-nya
 * jelas lokal, atau salah satu IP hasil resolusi DNS-nya berada di
 * range privat/reserved/link-local.
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestError('URL tidak valid');
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new BadRequestError('URL harus memakai skema http atau https');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new BadRequestError('URL menunjuk ke host yang tidak diizinkan');
  }

  // Kalau hostname sudah berupa literal IP (bukan domain), tidak
  // perlu resolusi DNS — cek langsung.
  if (isIP(hostname)) {
    assertSafeIpLiteral(hostname);
    return;
  }

  await resolveSafeAddresses(hostname);
}
