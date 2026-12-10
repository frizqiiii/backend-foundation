import type { Request, Response, NextFunction } from 'express';
import type { Permission } from '../security/permissions';
import { ForbiddenError, UnauthorizedError } from '../utils/http-error';

/**
 * F-P1-13 — penegak SCOPE API key untuk rute yang otorisasinya sengaja ada di Service (kepemilikan/moderasi) atau yang
 * memang terbuka untuk semua role (produk, event, webhook, upload). `requirePermission` tidak cocok di sana: ia juga
 * memeriksa permission ROLE, sehingga akan menutup akses JWT yang sah (mis. USER yang membuat webhook).
 *
 * Perilaku: request dengan JWT lolos apa adanya (perilaku lama tidak berubah). Request dengan API key HARUS membawa
 * `permission` di scope-nya, kalau tidak 403. Scope sudah dijamin subset permission role pemilik saat key dibuat
 * (`ApiKeyService.resolveScopes`), jadi pengecekan role tidak perlu diulang di sini.
 */
export function requireApiKeyScope(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    if (req.user.apiKeyScopes && !req.user.apiKeyScopes.includes(permission)) {
      throw new ForbiddenError(`API key ini tidak memiliki scope: ${permission}`);
    }
    next();
  };
}
