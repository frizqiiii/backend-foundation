import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';

/**
 * F-P1-17 — file dari provider lokal berasal dari upload user. Memakai `mountLocalStorage` + `express.static` SUNGGUHAN
 * di direktori sementara, lalu memeriksa header yang benar-benar diterima browser.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-headers-'));
jest.mock('../../config/env', () => ({
  env: { OBJECT_STORAGE_PROVIDER: 'local', LOCAL_STORAGE_DIR: dir },
}));
jest.mock('../../logger', () => ({ logger: { info: jest.fn() } }));

import { mountLocalStorage } from './local-storage.middleware';

const app = express();
mountLocalStorage(app);

beforeAll(() => {
  for (const name of ['a.png', 'b.jpg', 'c.pdf', 'd.html', 'e.svg']) {
    fs.writeFileSync(path.join(dir, name), 'x');
  }
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('mountLocalStorage — header keamanan file upload (F-P1-17)', () => {
  it.each(['a.png', 'b.jpg', 'c.pdf', 'd.html', 'e.svg'])(
    '%s: nosniff dan CSP sandbox selalu ada',
    async (name) => {
      const res = await request(app).get(`/local-uploads/${name}`);

      expect(res.status).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    }
  );

  it.each(['a.png', 'b.jpg'])(
    '%s (gambar) tetap inline, tanpa Content-Disposition',
    async (name) => {
      const res = await request(app).get(`/local-uploads/${name}`);

      expect(res.headers['content-disposition']).toBeUndefined();
    }
  );

  it.each(['c.pdf', 'd.html', 'e.svg'])('%s (bukan gambar aman) dipaksa diunduh', async (name) => {
    const res = await request(app).get(`/local-uploads/${name}`);

    expect(res.headers['content-disposition']).toBe('attachment');
  });
});
