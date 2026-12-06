import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';
import { UserRepository } from '../../modules/users/user.repository';
import { UploadRepository } from '../../modules/upload/upload.repository';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/http-error';
import { getTenantContext } from '../tenant/tenant-context';
import { hasPermission } from '../security/permissions';

// Instance module-level, pola sama dengan `user-scope.middleware.ts`.
const userRepository = new UserRepository(prisma);
const uploadRepository = new UploadRepository(prisma);

/**
 * F-P1-04 — `GET/DELETE /upload/:id`: pemilik ATAU pemegang `upload.moderate` boleh mengakses file
 * (`UploadService.assertCanAccess`). `file_uploads` tidak punya kolom tenant dan tidak ber-RLS, jadi `upload.moderate`
 * (ADMIN) berlaku GLOBAL: admin sebuah tenant bisa membaca metadata (URL objek, nama asli) dan MENGHAPUS objek S3 +
 * barisnya milik user tenant lain, cukup dengan UUID file-nya.
 *
 * Guard ini hanya menyentuh jalur MODERASI (non-pemilik yang memegang `upload.moderate`), supaya pemilik file dan
 * penolakan non-pemilik tanpa izin moderasi (dijawab `UploadService`) tidak berubah:
 *  - TENANT (header `X-Tenant-ID`; ikatan ke identitas dijamin S1): pemilik file harus ada di tenant itu; kalau tidak,
 *    404 yang SAMA dengan file tidak ada (keberadaan UUID tidak bisa diuji).
 *  - PLATFORM (tanpa header): hanya ADMIN yang tidak terikat tenant manapun; request API key ditolak (fail-closed).
 * File yang tidak ada dibiarkan lolos supaya `UploadService` memberi 404-nya sendiri. Izin moderasi dicek dari role
 * SEBELUM membaca file, sehingga hanya moderator yang membayar satu query tambahan.
 */
export async function requireUploadInModeratorScope(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    // Cek izin DULU dari role (tanpa query): user biasa (pemilik atau bukan) tidak kena query tambahan sama sekali.
    if (!hasPermission(req.user.role, 'upload.moderate')) {
      next();
      return;
    }
    const file = await uploadRepository.findById(req.params.id);
    if (!file || file.userId === req.user.id) {
      next();
      return;
    }

    const tenantId = getTenantContext().tenantId;
    if (tenantId != null) {
      const fileOwner = await userRepository.findByIdIncludingDeleted(file.userId);
      if (!fileOwner || fileOwner.tenantId !== tenantId) {
        throw new NotFoundError('File tidak ditemukan');
      }
      next();
      return;
    }

    if (req.user.apiKeyScopes) {
      throw new ForbiddenError('Aksi ini hanya untuk admin platform');
    }
    const requester = await userRepository.findById(req.user.id);
    if (!requester || requester.tenantId != null || requester.role !== 'ADMIN') {
      throw new ForbiddenError('Aksi ini hanya untuk admin platform');
    }
    next();
  } catch (error) {
    next(error);
  }
}
