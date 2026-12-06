import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';
import { UserRepository } from '../../modules/users/user.repository';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/http-error';
import { getTenantContext } from '../tenant/tenant-context';

// Instance module-level, pola sama dengan `stats-scope.middleware.ts` dan `auth.middleware.ts`.
const userRepository = new UserRepository(prisma);

/**
 * F-P1-03 — isolasi tenant untuk route admin yang memegang DATA USER (tabel `users`, yang TIDAK punya RLS: RLS hanya
 * di products, events, api_keys, webhook_endpoints, export_jobs). Untuk tabel ini isolasi hanya bisa datang dari kode
 * aplikasi, dan sebelum guard ini `user.manage`/`audit.read` berlaku GLOBAL: admin sebuah tenant bisa melihat semua
 * user lintas tenant dan menghapus/erasure user tenant lain hanya dengan UUID-nya.
 *
 * Dua mode, sama seperti statistik (R21, `requireTenantOrPlatformAdmin`):
 *  - TENANT (header `X-Tenant-ID`; ikatan header ke identitas dijamin S1): lolos, lalu `requireTargetUserInTenantScope`
 *    memastikan user target ada di tenant itu.
 *  - PLATFORM (tanpa header): hanya ADMIN yang tidak terikat tenant manapun. Admin bertenant yang sekadar MENGHILANGKAN
 *    header tidak boleh naik ke mode platform. User dibaca dari database (bukan klaim token); request lewat API key
 *    TIDAK dianggap platform (fail-closed, key bisa terikat tenant yang tidak terlihat di sini).
 */
// Literal ditulis LANGSUNG di `new ForbiddenError(...)` (bukan lewat konstanta) supaya pemindai katalog i18n
// (`catalog.spec.ts`) menemukannya, sesuai konvensi repo.
function platformOnlyError(): ForbiddenError {
  return new ForbiddenError('Tanpa header X-Tenant-ID, endpoint ini hanya untuk admin platform');
}

export async function requireTenantOrPlatformAdminForUsers(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    if (getTenantContext().tenantId != null) {
      next();
      return;
    }
    if (req.user.apiKeyScopes) {
      throw platformOnlyError();
    }
    const owner = await userRepository.findById(req.user.id);
    if (!owner || owner.tenantId != null || owner.role !== 'ADMIN') {
      throw platformOnlyError();
    }
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Untuk route dengan `:id` user di path. Di mode TENANT, user target harus milik tenant itu; kalau milik tenant lain
 * (atau admin platform, `tenantId` null) jawabannya 404 yang SAMA dengan user tidak ada, supaya keberadaan UUID di
 * tenant lain tidak bisa diuji. Di mode PLATFORM lolos (sudah disaring guard di atas). Memakai
 * `findByIdIncludingDeleted`: erasure justru menarget akun yang sudah soft-delete. User yang memang tidak ada dibiarkan
 * lolos supaya handler memberi 404-nya sendiri (perilaku lama tidak berubah).
 */
export async function requireTargetUserInTenantScope(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const tenantId = getTenantContext().tenantId;
    if (tenantId == null) {
      next();
      return;
    }
    const target = await userRepository.findByIdIncludingDeleted(req.params.id);
    if (target && target.tenantId !== tenantId) {
      throw new NotFoundError('User tidak ditemukan');
    }
    next();
  } catch (error) {
    next(error);
  }
}
