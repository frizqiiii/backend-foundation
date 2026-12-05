import {
  SSO_STATE_TTL_SECONDS,
  createSsoBinding,
  readCookie,
  ssoBindingCookieName,
  ssoBindingCookieOptions,
  ssoBindingMatches,
  ssoBindingSetCookieOptions,
} from './sso-browser-binding';
import { hashSecureToken } from '../../shared/utils/secure-token';

/** Temuan S1 (login CSRF) — pengikat `state` SSO ke browser yang memulai login. */
describe('sso-browser-binding', () => {
  describe('ssoBindingCookieName', () => {
    it('deterministik per state, berawalan sso_bind_ dan 16 hex', () => {
      expect(ssoBindingCookieName('state-a')).toBe(ssoBindingCookieName('state-a'));
      expect(ssoBindingCookieName('state-a')).toMatch(/^sso_bind_[0-9a-f]{16}$/);
    });

    it('state berbeda = nama berbeda (dua tab login tidak saling menimpa cookie)', () => {
      expect(ssoBindingCookieName('state-a')).not.toBe(ssoBindingCookieName('state-b'));
    });
  });

  describe('createSsoBinding', () => {
    it('nilai mentah acak 64 byte base64url dan hash = sha256 hex dari nilai itu', () => {
      const first = createSsoBinding();
      const second = createSsoBinding();

      expect(first.token).toMatch(/^[A-Za-z0-9_-]{86}$/);
      expect(first.hash).toBe(hashSecureToken(first.token));
      expect(first.token).not.toBe(second.token);
    });
  });

  describe('ssoBindingMatches', () => {
    const { token, hash } = createSsoBinding();

    it('cocok untuk pasangan nilai mentah dan hash-nya', () => {
      expect(ssoBindingMatches(token, hash)).toBe(true);
    });

    it.each([
      ['cookie tidak ada', undefined, hash],
      ['cookie kosong', '', hash],
      ['cookie milik login lain', createSsoBinding().token, hash],
      ['state lama tanpa bindingHash', token, undefined],
      ['bindingHash kosong', token, ''],
      ['bindingHash bukan string', token, 12345],
      ['bindingHash panjangnya beda', token, hash.slice(0, 32)],
    ])('%s: tidak cocok (fail-closed)', (_label, cookieValue, expectedHash) => {
      expect(ssoBindingMatches(cookieValue, expectedHash)).toBe(false);
    });
  });

  describe('opsi cookie', () => {
    it('http: HttpOnly, SameSite=Lax, tanpa Secure, path hanya rute SSO', () => {
      expect(ssoBindingCookieOptions('http://localhost:3000')).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/api/v1/auth/sso',
      });
    });

    it('https dengan prefix path di APP_BASE_URL: Secure dan path ikut prefix', () => {
      expect(ssoBindingCookieOptions('https://api.example.com/backend/')).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/backend/api/v1/auth/sso',
      });
    });

    it('APP_BASE_URL kosong tidak melempar (service yang menolak dengan pesan jelas)', () => {
      expect(ssoBindingCookieOptions('')).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/api/v1/auth/sso',
      });
    });

    it('opsi saat menyetel menambah maxAge = masa berlaku state (ms)', () => {
      expect(SSO_STATE_TTL_SECONDS).toBe(300);
      expect(ssoBindingSetCookieOptions('https://api.example.com')).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/api/v1/auth/sso',
        maxAge: 300_000,
      });
    });
  });

  describe('readCookie', () => {
    it('header tidak ada atau cookie tidak ada: undefined', () => {
      expect(readCookie(undefined, 'a')).toBeUndefined();
      expect(readCookie('b=1; c=2', 'a')).toBeUndefined();
    });

    it('mengambil cookie yang namanya PERSIS sama di antara banyak cookie (bukan awalan/akhiran)', () => {
      const header = 'xsso_bind_1=salah; sso_bind_12=salah-juga;  sso_bind_1 = benar ; z=9';
      expect(readCookie(header, 'sso_bind_1')).toBe('benar');
    });

    it('nilai yang memuat "=" dan percent-encoding dibaca utuh', () => {
      expect(readCookie('a=x%3Dy==; b=2', 'a')).toBe('x=y==');
    });

    it('percent-encoding rusak: dikembalikan mentah, tidak melempar', () => {
      expect(readCookie('a=%E0%A4%A', 'a')).toBe('%E0%A4%A');
    });

    it('bagian tanpa "=" dilewati', () => {
      expect(readCookie('rusak; a=1', 'a')).toBe('1');
    });
  });
});
