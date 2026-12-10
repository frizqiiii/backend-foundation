import { env } from '../../shared/config/env';
import { assertSafeOutboundUrl } from '../../shared/security/ssrf-guard';

/**
 * Temuan S2 (`docs/sso-security-audit.md`) — SSRF lewat `issuerUrl` SSO.
 *
 * `Issuer.discover(issuerUrl)` membuat request dari server, lalu `openid-client` mengikuti endpoint dari
 * dokumen metadata IdP. Dua titik dijaga dengan `assertSafeOutboundUrl` (sama seperti webhook):
 * 1. `issuerUrl` sendiri (saat disimpan DAN tepat sebelum discover saat login).
 * 2. Endpoint hasil discovery yang benar-benar diakses SERVER. `authorization_endpoint` dan
 *    `end_session_endpoint` sengaja tidak dicek: itu tujuan redirect BROWSER, bukan request server.
 *
 * `SSO_ALLOW_PRIVATE_ISSUER=true` (hanya development; production menolak start) melewati semuanya agar IdP di
 * localhost bisa dipakai.
 *
 * Batas yang diketahui (ditutup F-P1-11): guard me-resolve DNS sendiri, lalu klien HTTP `openid-client` me-resolve lagi.
 * Celah DNS rebinding di antaranya ditutup oleh `sso-http.ts`, yang mengunci koneksi `openid-client` ke alamat hasil
 * validasi (`pinnedLookup`); guard ini tetap berguna untuk menolak lebih awal dan untuk literal IP.
 */
const SERVER_FETCHED_ENDPOINTS = ['token_endpoint', 'jwks_uri', 'userinfo_endpoint'] as const;

export async function assertSafeSsoIssuerUrl(issuerUrl: string): Promise<void> {
  if (env.SSO_ALLOW_PRIVATE_ISSUER) {
    return;
  }
  await assertSafeOutboundUrl(issuerUrl);
}

export async function assertSafeSsoMetadata(metadata: object | undefined): Promise<void> {
  if (env.SSO_ALLOW_PRIVATE_ISSUER || !metadata) {
    return;
  }
  const fields = metadata as Record<string, unknown>;
  for (const key of SERVER_FETCHED_ENDPOINTS) {
    const value = fields[key];
    if (typeof value === 'string' && value.length > 0) {
      await assertSafeOutboundUrl(value);
    }
  }
}
