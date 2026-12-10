/**
 * F-P1-08 — URL endpoint webhook sering memuat kredensial di path atau query (`https://hooks.example.com/T0/B1/xxxx`,
 * `?token=...`, bahkan `user:pass@host`). Log pengiriman yang gagal hanya boleh memuat HOST tujuan, tidak pernah path,
 * query, atau userinfo. Spec ini memeriksa SELURUH argumen setiap panggilan logger (bukan satu field saja).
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

import { logger } from '../logger';
import { pinnedPost } from '../security/pinned-http';
import { processWebhookDeliveryJob } from './webhook-delivery.queue';

const SECRET_PATH = 'T0123/B456/super-secret-token';
const SECRET_QUERY = 'apikey=hunter2-very-secret';
const SECRET_USERINFO = 'svc-user:svc-pass';
const URL_WITH_SECRETS = `https://${SECRET_USERINFO}@hooks.example.com/${SECRET_PATH}?${SECRET_QUERY}`;

const jobFor = (url: string) => ({
  webhookEndpointId: 'wh-1',
  url,
  secret: 'endpoint-secret',
  eventType: 'product.created',
  payload: { id: 'p1' },
  deliveryId: 'delivery-1',
});

describe('processWebhookDeliveryJob — log tidak memuat URL penuh (F-P1-08)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  function allLogged(): string {
    const calls = [
      ...(logger.warn as jest.Mock).mock.calls,
      ...(logger.error as jest.Mock).mock.calls,
      ...(logger.info as jest.Mock).mock.calls,
    ];
    return JSON.stringify(calls);
  }

  it.each([500, 503, 404, 302])(
    'balasan %d: log memuat host tetapi TIDAK memuat path, query, atau userinfo',
    async (status) => {
      (pinnedPost as jest.Mock).mockResolvedValue({ status });

      await expect(processWebhookDeliveryJob(jobFor(URL_WITH_SECRETS))).rejects.toThrow();

      const logged = allLogged();
      expect(logged).toContain('hooks.example.com');
      expect(logged).not.toContain(SECRET_PATH);
      expect(logged).not.toContain(SECRET_QUERY);
      expect(logged).not.toContain('svc-pass');
      expect(logged).not.toContain('svc-user');
    }
  );

  it('pesan error yang dilempar (masuk log worker dan dead-letter) juga tidak memuat URL', async () => {
    (pinnedPost as jest.Mock).mockResolvedValue({ status: 500 });

    const error = await processWebhookDeliveryJob(jobFor(URL_WITH_SECRETS)).catch((e: Error) => e);

    expect((error as Error).message).not.toContain(SECRET_PATH);
    expect((error as Error).message).not.toContain(SECRET_QUERY);
  });
});
