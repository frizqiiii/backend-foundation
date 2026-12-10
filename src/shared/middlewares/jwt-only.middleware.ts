import type { Request, Response, NextFunction } from 'express';
import { isApiKeyAuthenticated } from '../security/api-key-auth';
import { ForbiddenError, UnauthorizedError } from '../utils/http-error';

/**
 * F-P1-12 — rute kredensial dan akun hanya untuk SESI LOGIN (JWT), bukan API key.
 *
 * Scope API key hanya ditegakkan `requirePermission`. Rute yang hanya dijaga `authMiddleware` (manajemen API key, MFA,
 * sesi, riwayat login, erasure akun) otomatis memberi key apa pun, seberapa sempit scope-nya, hak penuh pemiliknya:
 * `POST /api-keys` tanpa `scopes` bahkan mencetak key BARU yang mewarisi seluruh permission role pemilik, dan key baru itu
 * tidak ikut tercabut saat key aslinya dicabut. Operasi-operasi ini menyangkut identitas dan kredensial pemilik, bukan
 * pekerjaan integrasi, sehingga tidak ada kasus pakai yang sah untuk API key; penolakannya per jenis autentikasi, bukan
 * per scope (key ber-scope lengkap pun ditolak).
 *
 * Wajib dipasang SETELAH `authMiddleware`. Sengaja membaca hasil autentikasi (`isApiKeyAuthenticated`, dari `req.user.jti`),
 * bukan header `Authorization`, sama seperti guard lain (`platform-admin`, `user-scope`).
 */
export function requireJwtAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw new UnauthorizedError();
  }
  if (isApiKeyAuthenticated(req)) {
    throw new ForbiddenError('Endpoint ini hanya bisa diakses dengan login (JWT), bukan API key');
  }
  next();
}
