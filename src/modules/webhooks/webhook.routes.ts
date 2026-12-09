import { Router } from 'express';
import { asyncHandler } from '../../shared/middlewares/async-handler';
import { authMiddleware } from '../../shared/middlewares/auth.middleware';
import { requireApiKeyScope } from '../../shared/middlewares/api-key-scope.middleware';
import { idempotencyMiddleware } from '../../shared/reliability/idempotency.middleware';
import { webhookService } from './webhook.instance';
import { WebhookController } from './webhook.controller';

const webhookController = new WebhookController(webhookService);

export const webhookRouter = Router();

// Phase 18 — `idempotencyMiddleware` diletakkan SETELAH
// `authMiddleware` (WAJIB urutannya begini, bukan sebaliknya) supaya
// `req.user.id` sudah terisi saat middleware ini membaca-nya untuk
// membentuk cache key. HANYA dipasang di `POST` — registrasi endpoint
// webhook adalah operasi non-idempotent secara alami (retry naif
// tanpa ini akan membuat endpoint dobel); `GET`/`DELETE` di bawah
// SUDAH idempotent secara alami (baca berulang aman, hapus berulang
// tetap berakhir di state yang sama), tidak butuh mekanisme ini.
webhookRouter.post(
  '/',
  authMiddleware,
  requireApiKeyScope('webhook.manage'),
  idempotencyMiddleware({ scope: 'webhooks.create' }),
  asyncHandler(webhookController.create)
);
webhookRouter.get(
  '/',
  authMiddleware,
  requireApiKeyScope('webhook.manage'),
  asyncHandler(webhookController.list)
);
webhookRouter.delete(
  '/:id',
  authMiddleware,
  requireApiKeyScope('webhook.manage'),
  asyncHandler(webhookController.revoke)
);

export { webhookService };
