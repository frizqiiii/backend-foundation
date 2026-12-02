import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';
import { UserRepository } from '../../modules/users/user.repository';
import { ForbiddenError, UnauthorizedError } from '../utils/http-error';

// Instance module-level, pola sama dengan `stats-scope.middleware.ts`.
const userRepository = new UserRepository(prisma);

/**
 * Admin PLATFORM = user ber-role ADMIN yang TIDAK terikat tenant manapun (`tenantId` null). Dipasang SETELAH
 * `authMiddleware` dan `requirePermission(...)` pada route yang mengelola tenant LAIN (`/tenants`, `/auth/admin/sso/:slug`).
 *
 * Masalah sebelumnya: `tenant.manage` dan `sso.manage` dipegang SETIAP user ber-role ADMIN, dan tidak ada yang
 * membandingkan tenant si admin dengan tenant yang dikelola. Terbukti di Compose: `admin@example.com` (tenant `default`)
 * bisa `GET /tenants` (melihat semua tenant) dan lolos otorisasi `/auth/admin/sso/acme`. Admin tenant A bisa mengarahkan
 * SSO tenant B ke IdP-nya (lalu orang dari IdP itu login ke tenant B) atau men-suspend tenant lain.
 *
 * Aturan (fail-closed): user dibaca dari database (bukan klaim token) supaya perubahan role/tenant langsung berlaku;
 * request lewat API key DITOLAK (key bisa terikat tenant yang tidak terlihat di sini); user tidak ada, non-ADMIN, atau
 * ber-tenant ditolak. Header `X-Tenant-ID` tidak memengaruhi keputusan ini.
 */
export async function requirePlatformAdmin(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    if (req.user.apiKeyScopes) {
      throw new ForbiddenError('Aksi ini hanya untuk admin platform');
    }
    const owner = await userRepository.findById(req.user.id);
    if (!owner || owner.tenantId != null || owner.role !== 'ADMIN') {
      throw new ForbiddenError('Aksi ini hanya untuk admin platform');
    }
    next();
  } catch (error) {
    next(error);
  }
}
