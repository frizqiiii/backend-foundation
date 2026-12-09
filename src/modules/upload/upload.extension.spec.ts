import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { extensionForMimetype } from '../../shared/security/file-signature';

/**
 * F-P1-14 — ekstensi key penyimpanan HARUS berasal dari tipe yang sudah divalidasi (magic bytes), bukan dari nama file
 * buatan client. Memakai `UploadService` + `localStorageProvider` + `express.static` SUNGGUHAN (hanya tabel DB yang
 * dipalsukan), supaya yang dikunci adalah akibat nyatanya: Content-Type yang diterima browser.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-ext-'));

jest.mock('../../shared/config/env', () => ({
  env: { OBJECT_STORAGE_PROVIDER: 'local', LOCAL_STORAGE_DIR: dir },
}));
jest.mock('../../shared/integrations/storage', () => ({
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  objectStorageProvider: require('../../shared/integrations/storage/local-storage.provider')
    .localStorageProvider,
}));

import { UploadService } from './upload.service';
import type { UploadRepository } from './upload.repository';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('<script>alert(document.domain)</script>'),
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PDF = Buffer.from('%PDF-1.4 isi');

const repo = {
  create: async (data: Record<string, unknown>) => ({ id: 'rec-1', ...data }),
} as unknown as UploadRepository;
const service = new UploadService(repo);

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('F-P1-14 — ekstensi key dari tipe tervalidasi, bukan nama file client', () => {
  it.each([
    { originalname: 'evil.html', buffer: PNG, mimetype: 'image/png', ext: '.png' },
    { originalname: 'x.php', buffer: JPEG, mimetype: 'image/jpeg', ext: '.jpg' },
    { originalname: 'laporan.svg', buffer: PDF, mimetype: 'application/pdf', ext: '.pdf' },
    { originalname: 'tanpa-ekstensi', buffer: PNG, mimetype: 'image/png', ext: '.png' },
    { originalname: 'a.b.html.png.htm', buffer: PNG, mimetype: 'image/png', ext: '.png' },
  ])(
    '$originalname ($mimetype) -> key berakhir $ext dan disajikan sebagai tipe aslinya, bukan text/html',
    async ({ originalname, buffer, mimetype, ext }) => {
      const out = await service.uploadFile({ buffer, mimetype, originalname }, 'u1');

      expect(out.key).toMatch(new RegExp(`^uploads/[0-9a-f-]{36}\\${ext}$`));

      const app = express();
      app.use('/local-uploads', express.static(dir));
      const res = await request(app).get(out.url);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain(mimetype);
      expect(res.headers['content-type']).not.toContain('text/html');
    }
  );

  it('nama asli tetap disimpan sebagai metadata (bukan dibuang)', async () => {
    const created: Array<Record<string, unknown>> = [];
    const spy = {
      create: async (d: Record<string, unknown>) => {
        created.push(d);
        return { id: 'r', ...d };
      },
    } as unknown as UploadRepository;
    await new UploadService(spy).uploadFile(
      { buffer: PNG, mimetype: 'image/png', originalname: 'evil.html' },
      'u1'
    );
    expect(created[0].originalName).toBe('evil.html');
  });
});

describe('extensionForMimetype', () => {
  it('memetakan 5 tipe yang diizinkan dan fail-closed untuk selainnya', () => {
    expect(extensionForMimetype('image/jpeg')).toBe('.jpg');
    expect(extensionForMimetype('image/png')).toBe('.png');
    expect(extensionForMimetype('image/gif')).toBe('.gif');
    expect(extensionForMimetype('image/webp')).toBe('.webp');
    expect(extensionForMimetype('application/pdf')).toBe('.pdf');
    expect(extensionForMimetype('text/html')).toBe('');
  });
});
