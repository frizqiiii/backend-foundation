import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * F-P1-06 — pengiriman webhook TIDAK boleh mengikuti redirect. `assertSafeOutboundUrl` hanya memeriksa URL AWAL; kalau
 * `fetch` mengikuti `Location`, host publik milik penyerang (lolos guard) cukup membalas `302 -> http://<alamat
 * internal>/` dan server mengirim request ke tujuan internal itu (blind SSRF, melewati guard).
 *
 * Spec ini memakai transport ASLI (`pinnedPost`; sebelum F-P1-10: `fetch`) dan dua server HTTP lokal: `attacker` (stand-in host publik yang lolos guard, karena
 * guard di-mock) membalas redirect, `internal` (stand-in layanan internal/metadata) mencatat setiap request yang
 * sampai. Jaminan yang dikunci: `internal` TIDAK PERNAH menerima request apa pun.
 */
jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({ add: jest.fn().mockResolvedValue(undefined) })),
}));

// Guard di-mock supaya 127.0.0.1 dianggap "publik": yang diuji di sini perilaku fetch setelah guard lolos.
jest.mock('../security/ssrf-guard', () => ({
  assertSafeOutboundUrl: jest.fn().mockResolvedValue(undefined),
  assertSafeIpLiteral: jest.fn(),
  resolveSafeAddresses: jest.fn().mockResolvedValue([{ address: '127.0.0.1', family: 4 }]),
}));

jest.setTimeout(30_000);

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

describe('processWebhookDeliveryJob — redirect tidak diikuti (F-P1-06)', () => {
  let internal: http.Server;
  let attacker: http.Server;
  let internalHits: Array<{ method?: string; url?: string }>;
  let attackerPort: number;
  let internalPort: number;
  let redirectStatus = 302;
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  let processWebhookDeliveryJob: typeof import('./webhook-delivery.queue').processWebhookDeliveryJob;

  beforeAll(async () => {
    internalHits = [];
    internal = http.createServer((req, res) => {
      internalHits.push({ method: req.method, url: req.url });
      res.statusCode = 200;
      res.end('internal secret');
    });
    internalPort = await listen(internal);

    attacker = http.createServer((_req, res) => {
      res.statusCode = redirectStatus;
      res.setHeader('Location', `http://127.0.0.1:${internalPort}/latest/meta-data/`);
      res.end();
    });
    attackerPort = await listen(attacker);

    await jest.isolateModulesAsync(async () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      processWebhookDeliveryJob = require('./webhook-delivery.queue').processWebhookDeliveryJob;
    });
  });

  afterAll(async () => {
    await close(attacker);
    await close(internal);
  });

  beforeEach(() => {
    internalHits.length = 0;
  });

  const jobFor = (url: string) => ({
    webhookEndpointId: 'wh-1',
    url,
    secret: 'endpoint-secret',
    eventType: 'product.created',
    payload: { id: 'p1' },
    deliveryId: 'delivery-1',
  });

  it.each([301, 302, 303, 307, 308])(
    'endpoint membalas %d ke alamat internal -> pengiriman GAGAL dan alamat internal TIDAK menerima request',
    async (status) => {
      redirectStatus = status;

      await expect(
        processWebhookDeliveryJob(jobFor(`http://127.0.0.1:${attackerPort}/hook`))
      ).rejects.toThrow(/redirect/i);

      expect(internalHits).toEqual([]);
    }
  );

  it('endpoint yang membalas 200 langsung tetap berhasil (pengiriman normal tidak rusak)', async () => {
    const ok = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end('ok');
    });
    const port = await listen(ok);
    try {
      await expect(
        processWebhookDeliveryJob(jobFor(`http://127.0.0.1:${port}/hook`))
      ).resolves.toBeUndefined();
    } finally {
      await close(ok);
    }
  });
});
