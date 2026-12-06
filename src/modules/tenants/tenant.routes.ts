import { Router } from 'express';
import { prisma } from '../../shared/config/database';
import { asyncHandler } from '../../shared/middlewares/async-handler';
import { authMiddleware } from '../../shared/middlewares/auth.middleware';
import { requirePermission } from '../../shared/middlewares/permission.middleware';
import { requirePlatformAdmin } from '../../shared/middlewares/platform-admin.middleware';
import { TenantRepository } from './tenant.repository';
import { TenantService } from './tenant.service';
import { TenantController } from './tenant.controller';
import { AuditRepository } from '../audit/audit.repository';
import { AuditService } from '../audit/audit.service';

const tenantRepository = new TenantRepository(prisma);
const tenantService = new TenantService(tenantRepository);
const auditService = new AuditService(new AuditRepository(prisma));
const tenantController = new TenantController(tenantService, auditService);

export const tenantRouter = Router();

// Seluruh endpoint modul ini juga hanya untuk admin PLATFORM (`requirePlatformAdmin`: ADMIN tanpa tenant), karena
// mengelola tenant LAIN; ADMIN yang terikat satu tenant tidak boleh menjangkau tenant lain.
// Seluruh endpoint modul ini di bawah SATU permission `tenant.manage`
// — pola yang sama dengan `feature-flag.routes.ts` (hanya ADMIN yang
// berinteraksi dengan pengelolaan tenant sama sekali di fase ini).
tenantRouter.get(
  '/',
  authMiddleware,
  requirePermission('tenant.manage'),
  requirePlatformAdmin,
  asyncHandler(tenantController.list)
);
tenantRouter.post(
  '/',
  authMiddleware,
  requirePermission('tenant.manage'),
  requirePlatformAdmin,
  asyncHandler(tenantController.create)
);
// Fase 2 (item 2.11) — ganti plan (kuota rate limit) sebuah tenant.
tenantRouter.patch(
  '/:id/plan',
  authMiddleware,
  requirePermission('tenant.manage'),
  requirePlatformAdmin,
  asyncHandler(tenantController.updatePlan)
);
// T3 — ganti status (ACTIVE/SUSPENDED) sebuah tenant.
tenantRouter.patch(
  '/:id/status',
  authMiddleware,
  requirePermission('tenant.manage'),
  requirePlatformAdmin,
  asyncHandler(tenantController.updateStatus)
);
// Temuan self-join — buka/tutup pendaftaran mandiri (register dengan header tenant).
tenantRouter.patch(
  '/:id/self-signup',
  authMiddleware,
  requirePermission('tenant.manage'),
  requirePlatformAdmin,
  asyncHandler(tenantController.updateSelfSignup)
);

export { tenantService };
