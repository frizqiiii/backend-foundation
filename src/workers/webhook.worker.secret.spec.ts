/**
 * F-P1-09 — job lama (sebelum perbaikan) yang sudah antre di Redis masih membawa `secret` plaintext. Saat job gagal
 * permanen, handler `failed` menyalin `job.data` ke dead-letter queue: field `secret` TIDAK boleh ikut tersalin.
 */
const moveToDeadLetter = jest.fn();
const capturedHandlers: Record<string, (...args: unknown[]) => void> = {};

jest.mock('bullmq', () => ({
  Worker: jest.fn().mockImplementation(() => ({
    on: jest.fn((event: string, handler: (...args: unknown[]) => void) => {
      capturedHandlers[event] = handler;
    }),
  })),
}));
jest.mock('../shared/queue/connection', () => ({ queueConnection: {} }));
jest.mock('../shared/queue/webhook-delivery.queue', () => ({
  processWebhookDeliveryJob: jest.fn(),
}));
jest.mock('../shared/queue/dead-letter.queue', () => ({
  moveToDeadLetter: (arg: unknown) => moveToDeadLetter(arg),
}));
jest.mock('../shared/queue/queue.metrics', () => ({ observeQueueProcessingTime: jest.fn() }));
jest.mock('../shared/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));
jest.mock('../shared/observability/bullmq-telemetry', () => ({ bullMQTelemetry: null }));

describe('webhook.worker — dead-letter tidak menyalin secret (F-P1-09)', () => {
  beforeAll(() => {
    require('./webhook.worker');
  });

  beforeEach(() => moveToDeadLetter.mockClear());

  const exhausted = (data: Record<string, unknown>) => ({
    id: 'job-1',
    name: 'product.created',
    data,
    attemptsMade: 4,
    opts: { attempts: 4 },
  });

  it('job LAMA ber-`secret` plaintext: data di dead-letter tidak memuat secret, field lain utuh', async () => {
    const job = exhausted({
      webhookEndpointId: 'wh-1',
      url: 'https://example.com/hook',
      secret: 'legacy-plaintext-secret',
      eventType: 'product.created',
    });

    capturedHandlers.failed(job, new Error('endpoint 500'));
    await new Promise(process.nextTick);

    expect(moveToDeadLetter).toHaveBeenCalledTimes(1);
    const sent = moveToDeadLetter.mock.calls[0][0];
    expect(JSON.stringify(sent)).not.toContain('legacy-plaintext-secret');
    expect(sent.data).toEqual({
      webhookEndpointId: 'wh-1',
      url: 'https://example.com/hook',
      eventType: 'product.created',
    });
  });

  it('job BARU ber-`encryptedSecret`: ciphertext tetap ikut (bukan rahasia mentah), data tidak diubah', async () => {
    const job = exhausted({ webhookEndpointId: 'wh-1', encryptedSecret: 'iv:tag:ct' });

    capturedHandlers.failed(job, new Error('endpoint 500'));
    await new Promise(process.nextTick);

    expect(moveToDeadLetter.mock.calls[0][0].data).toEqual({
      webhookEndpointId: 'wh-1',
      encryptedSecret: 'iv:tag:ct',
    });
  });
});
