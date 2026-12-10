/**
 * F-P1-09 — sisi worker: secret didekripsi SAAT pengiriman dari `encryptedSecret`; job lama (sebelum perbaikan) yang
 * masih membawa `secret` plaintext tetap terkirim; job tanpa secret gagal; dan kegagalan dekripsi tidak membocorkan
 * apa pun. `pinnedPost` di-mock untuk menangkap header yang dikirim.
 */
jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({ add: jest.fn().mockResolvedValue(undefined) })),
}));
jest.mock('../security/ssrf-guard', () => ({
  assertSafeOutboundUrl: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../security/pinned-http', () => ({ pinnedPost: jest.fn() }));
jest.mock('../logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

import { pinnedPost } from '../security/pinned-http';
import { encryptionService } from '../security/encryption.service';
import { signWebhookPayload } from '../integrations/webhook/webhook-signer';
import { processWebhookDeliveryJob } from './webhook-delivery.queue';
import type { WebhookDeliveryJobData } from './webhook-delivery.queue';

const mockedPost = pinnedPost as jest.Mock;
const RAW_SECRET = 'whsec-raw-0123456789abcdef0123456789abcdef';

const base = {
  webhookEndpointId: 'wh-1',
  url: 'https://example.com/hook',
  eventType: 'product.created',
  payload: { id: 'p1' },
  deliveryId: 'delivery-1',
};

function sentHeaders(): Record<string, string> {
  return mockedPost.mock.calls[0][1].headers;
}

function expectedSignature(): string {
  const { body, headers } = mockedPost.mock.calls[0][1];
  return signWebhookPayload(body, RAW_SECRET, Number(headers['X-Webhook-Timestamp']));
}

describe('processWebhookDeliveryJob — secret (F-P1-09)', () => {
  beforeEach(() => {
    mockedPost.mockReset().mockResolvedValue({ status: 200 });
  });

  it('job BARU: mendekripsi encryptedSecret dan menandatangani dengan secret mentah yang benar', async () => {
    const job: WebhookDeliveryJobData = {
      ...base,
      encryptedSecret: encryptionService.encrypt(RAW_SECRET),
    };

    await processWebhookDeliveryJob(job);

    expect(sentHeaders()['X-Webhook-Signature']).toBe(expectedSignature());
  });

  it('job LAMA (masa transisi): `secret` plaintext tetap dipakai dan menghasilkan signature yang sama', async () => {
    await processWebhookDeliveryJob({ ...base, secret: RAW_SECRET });

    expect(sentHeaders()['X-Webhook-Signature']).toBe(expectedSignature());
  });

  it('secret mentah tidak pernah ikut terkirim sebagai header atau body', async () => {
    await processWebhookDeliveryJob({
      ...base,
      encryptedSecret: encryptionService.encrypt(RAW_SECRET),
    });

    const { headers, body } = mockedPost.mock.calls[0][1];
    expect(JSON.stringify(headers)).not.toContain(RAW_SECRET);
    expect(body).not.toContain(RAW_SECRET);
  });

  it('job tanpa secret sama sekali gagal dan TIDAK ada pengiriman', async () => {
    const job = { ...base } as unknown as WebhookDeliveryJobData;

    await expect(processWebhookDeliveryJob(job)).rejects.toThrow('tidak membawa secret');
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('ciphertext rusak/dikunci kunci lain: job gagal, TIDAK ada pengiriman, pesan error tidak memuat ciphertext', async () => {
    const encryptedSecret = encryptionService.encrypt(RAW_SECRET);
    const [iv, tag, ct] = encryptedSecret.split(':');
    const tampered = [iv, tag, Buffer.from('tampered').toString('base64') + ct].join(':');

    const error = await processWebhookDeliveryJob({ ...base, encryptedSecret: tampered }).catch(
      (e: Error) => e
    );

    // Bukan `toBeInstanceOf(Error)`: error dari modul `crypto` bawaan Node berasal dari realm lain di dalam Jest.
    expect(typeof (error as Error).message).toBe('string');
    expect(mockedPost).not.toHaveBeenCalled();
    expect((error as Error).message).not.toContain(RAW_SECRET);
    expect((error as Error).message).not.toContain(ct);
  });
});
