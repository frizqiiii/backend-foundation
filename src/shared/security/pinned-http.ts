import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { assertSafeIpLiteral, resolveSafeAddresses } from './ssrf-guard';

/**
 * Pengiriman HTTP POST keluar yang MENGUNCI alamat tujuan (F-P1-10, anti DNS rebinding).
 *
 * Masalah: `assertSafeOutboundUrl` me-resolve hostname lalu memeriksa IP-nya, tetapi `fetch` kemudian me-resolve
 * LAGI saat connect. Pemilik domain (TTL 0) bisa menjawab IP publik saat pengecekan dan `127.0.0.1` /
 * `169.254.169.254` saat connect — guard lolos, request tetap menuju alamat internal.
 *
 * Di sini socket memakai `lookup` kustom yang me-resolve, MEMVALIDASI, dan mengembalikan alamat yang akan dipakai
 * socket itu sendiri: yang diperiksa dan yang disambung adalah SATU hasil resolusi yang sama. Hostname asli tetap
 * dipakai untuk SNI/verifikasi sertifikat TLS dan header Host, jadi HTTPS tidak terpengaruh.
 *
 * Ditulis dengan `node:http(s)` (bukan `fetch`) karena `fetch` tidak menyediakan hook connect-time tanpa dependensi
 * tambahan (dispatcher undici). Sengaja:
 *  - tanpa keep-alive (`agent: false`) — setiap pengiriman divalidasi ulang, tidak ada socket lama yang bertahan
 *    melewati perubahan DNS;
 *  - redirect TIDAK diikuti (status 3xx dikembalikan apa adanya, lihat F-P1-06);
 *  - body respons tidak dibaca, koneksi langsung ditutup setelah header diterima.
 */
export interface PinnedPostInit {
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}

export interface PinnedPostResult {
  status: number;
}

/** `lookup` untuk socket: resolve + validasi, lalu kembalikan alamat yang sama yang akan disambung. */
export const pinnedLookup: LookupFunction = (hostname, options, callback) => {
  resolveSafeAddresses(hostname).then(
    (addresses) => {
      if (options.all) {
        (callback as unknown as (err: null, addrs: typeof addresses) => void)(null, addresses);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    },
    (error: Error) => callback(error, '', 4)
  );
};

export function pinnedPost(url: string, init: PinnedPostInit): Promise<PinnedPostResult> {
  const target = new URL(url);
  const isHttps = target.protocol === 'https:';
  if (!isHttps && target.protocol !== 'http:') {
    return Promise.reject(new Error('Skema URL tidak didukung'));
  }

  // URL IPv6 literal memakai kurung siku (`[::1]`); Node tidak memanggil `lookup` untuk literal IP, jadi cek di sini.
  const hostname = target.hostname.replace(/^\[|\]$/g, '');
  if (isIP(hostname)) {
    try {
      assertSafeIpLiteral(hostname);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  return new Promise<PinnedPostResult>((resolve, reject) => {
    const request = (isHttps ? https : http).request(
      {
        hostname,
        port: target.port || (isHttps ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: { ...init.headers, 'Content-Length': Buffer.byteLength(init.body) },
        agent: false,
        lookup: pinnedLookup,
        signal: init.signal,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        response.destroy();
        resolve({ status });
      }
    );
    request.on('error', reject);
    request.end(init.body);
  });
}
