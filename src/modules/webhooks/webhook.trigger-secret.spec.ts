import { WebhookService } from './webhook.service';
import type { WebhookRepository } from './webhook.repository';
import { encryptionService } from '../../shared/security/encryption.service';
import { enqueueWebhookDelivery } from '../../shared/queue/webhook-delivery.queue';

/**
 * F-P1-09 — data job webhook disimpan di Redis (dan disalin ke dead-letter queue saat gagal permanen). Secret HMAC
 * endpoint TIDAK BOLEH ada di sana sebagai plaintext: yang dibawa job adalah CIPHERTEXT yang sama dengan di database
 * (AES-256-GCM), didekripsi worker saat pengiriman.
 */
jest.mock('../../shared/queue/webhook-delivery.queue', () => ({
  enqueueWebhookDelivery: jest.fn(),
}));
jest.mock('../../shared/security/ssrf-guard', () => ({ assertSafeOutboundUrl: jest.fn() }));

const mockedEnqueue = enqueueWebhookDelivery as jest.Mock;

describe('WebhookService.trigger — secret tidak masuk data job (F-P1-09)', () => {
  const RAW_SECRET = 'raw-secret-value-0123456789abcdef';

  it('data job tidak memuat secret plaintext (di properti mana pun) dan membawa ciphertext yang bisa didekripsi', async () => {
    const encryptedSecret = encryptionService.encrypt(RAW_SECRET);
    const repo = {
      findActiveByEventType: jest.fn().mockResolvedValue([
        {
          id: 'wh-1',
          userId: 'user-1',
          tenantId: null,
          url: 'https://example.com/webhook',
          secret: encryptedSecret,
          eventTypes: ['product.created'],
          active: true,
          createdAt: new Date(),
          revokedAt: null,
        },
      ]),
    } as unknown as jest.Mocked<WebhookRepository>;

    await new WebhookService(repo).trigger('product.created', { id: 'p1' });

    expect(mockedEnqueue).toHaveBeenCalledTimes(1);
    const jobData = mockedEnqueue.mock.calls[0][0];
    // Seluruh data job — persis yang diserialisasi BullMQ ke Redis — tidak boleh memuat secret mentah.
    expect(JSON.stringify(jobData)).not.toContain(RAW_SECRET);
    expect(jobData).not.toHaveProperty('secret');
    expect(jobData.encryptedSecret).toBe(encryptedSecret);
    expect(encryptionService.decrypt(jobData.encryptedSecret)).toBe(RAW_SECRET);
  });
});
