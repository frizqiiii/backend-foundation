import { custom } from 'openid-client';
import { env } from '../../shared/config/env';
import { pinnedLookup } from '../../shared/security/pinned-http';

/**
 * F-P1-11 — kunci koneksi HTTP `openid-client` ke alamat yang divalidasi (anti DNS rebinding).
 *
 * Temuan S2 menjaga `issuerUrl` dan endpoint hasil discovery dengan `assertSafeOutboundUrl`, tetapi guard
 * me-resolve DNS sendiri lalu `openid-client` me-resolve LAGI saat connect: pemilik domain (TTL 0) bisa menjawab IP
 * publik saat dicek dan `127.0.0.1` / `169.254.169.254` saat connect. `openid-client` v5 memakai `http(s).request`
 * mentah dan meneruskan opsi `lookup`, jadi `pinnedLookup` (resolve + validasi + kembalikan alamat yang sama yang akan
 * disambung socket; lihat `shared/security/pinned-http.ts`) dipasang sebagai default untuk SEMUA request-nya:
 * discovery, JWKS, token endpoint, userinfo. Tanpa dependensi baru.
 *
 * Catatan:
 *  - `setHttpOptionsDefaults` bersifat global di proses; hanya modul SSO yang memakai `openid-client`.
 *  - Dilewati kalau `SSO_ALLOW_PRIVATE_ISSUER=true` (hanya development; production menolak start) agar IdP di
 *    localhost tetap bisa dipakai — sama seperti `sso-issuer-guard.ts`.
 *  - Pengecekan `assertSafeSso*` TETAP dipakai: menolak lebih awal dengan pesan jelas dan menutup literal IP, yang
 *    tidak melewati `lookup`.
 *  - Idempoten (aman dipanggil di setiap `buildOidcClient`).
 */
let configured = false;

export function configureSsoHttpClient(): void {
  if (configured || env.SSO_ALLOW_PRIVATE_ISSUER) {
    return;
  }
  custom.setHttpOptionsDefaults({ lookup: pinnedLookup });
  configured = true;
}
