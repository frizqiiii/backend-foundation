import { createHash, timingSafeEqual } from 'crypto';
import type { CookieOptions } from 'express';
import { generateSecureToken, hashSecureToken } from '../../shared/utils/secure-token';

/**
 * Temuan S1 (login CSRF) — mengikat `state` SSO ke browser yang memulai login.
 *
 * Tanpa pengikat, `state`/`nonce`/`code_verifier` hanya ada di Redis: penyerang bisa memulai login di
 * browsernya sendiri, berhenti sebelum membuka URL callback, lalu membuat korban membukanya; server menukar
 * kode IdP milik penyerang dan korban masuk sebagai akun penyerang. PKCE dan `state` tidak menolong karena
 * keduanya milik penyerang.
 *
 * Pengikat: saat `/login`, server membuat nilai acak, menyimpan HASH-nya di data `state` di Redis, dan
 * mengirim nilai mentahnya sebagai cookie `HttpOnly; SameSite=Lax` yang path-nya hanya mencakup
 * `/api/v1/auth/sso`. Callback wajib membawa cookie yang hash-nya cocok; browser korban tidak punya cookie
 * itu (cookie milik browser penyerang).
 *
 * Nama cookie diturunkan dari `state` (`sso_bind_<16 hex sha256(state)>`), jadi dua login bersamaan di
 * browser yang sama (dua tab) tidak saling menimpa.
 *
 * BATAS (diterima, opsi A): ini TIDAK menutup "jalur 2" — penyerang menyelesaikan callback di browsernya
 * sendiri lalu mengirim kode tukar (`SSO_FRONTEND_CALLBACK_URL?code=...`) ke korban. Lihat
 * `docs/sso-security-audit.md` S1.
 */

/** Masa berlaku `state` di Redis DAN cookie pengikat (detik); keduanya harus sama. */
export const SSO_STATE_TTL_SECONDS = 300;

const COOKIE_NAME_PREFIX = 'sso_bind_';
const SSO_ROUTE_PATH = '/api/v1/auth/sso';

export function ssoBindingCookieName(state: string): string {
  return COOKIE_NAME_PREFIX + createHash('sha256').update(state).digest('hex').slice(0, 16);
}

/** Nilai mentah (untuk cookie) dan hash-nya (untuk Redis). */
export function createSsoBinding(): { token: string; hash: string } {
  const token = generateSecureToken();
  return { token, hash: hashSecureToken(token) };
}

/** `false` kalau salah satu tidak ada (termasuk `state` lama tanpa `bindingHash`): fail-closed. */
export function ssoBindingMatches(token: string | undefined, expectedHash: unknown): boolean {
  if (!token || typeof expectedHash !== 'string' || expectedHash.length === 0) {
    return false;
  }
  const actual = Buffer.from(hashSecureToken(token), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Atribut cookie. `Secure` hanya kalau backend diakses lewat https (`APP_BASE_URL`), supaya IdP lokal di
 * http://localhost tetap bisa dipakai saat development. `SameSite=Lax` (bukan `Strict`): callback adalah
 * navigasi top-level GET dari domain IdP, dan `Strict` tidak mengirim cookie pada navigasi lintas-site itu.
 * Tanpa `maxAge` di sini; pemanggil menambahkannya saat MENYETEL (lihat `ssoBindingSetCookieOptions`),
 * karena `res.clearCookie` di Express 4 menolak/mengabaikan `maxAge`.
 */
export function ssoBindingCookieOptions(appBaseUrl: string): CookieOptions {
  let basePath = '';
  let secure = false;
  if (appBaseUrl) {
    const base = new URL(appBaseUrl);
    basePath = base.pathname.replace(/\/+$/, '');
    secure = base.protocol === 'https:';
  }
  return { httpOnly: true, sameSite: 'lax', secure, path: `${basePath}${SSO_ROUTE_PATH}` };
}

export function ssoBindingSetCookieOptions(appBaseUrl: string): CookieOptions {
  return { ...ssoBindingCookieOptions(appBaseUrl), maxAge: SSO_STATE_TTL_SECONDS * 1000 };
}

/** Membaca satu cookie dari header `Cookie` tanpa dependensi tambahan (aplikasi ini tidak memakai cookie-parser). */
export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index === -1 || part.slice(0, index).trim() !== name) {
      continue;
    }
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return undefined;
}
