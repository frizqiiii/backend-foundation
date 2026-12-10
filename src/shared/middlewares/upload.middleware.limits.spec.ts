import express from 'express';
import request from 'supertest';
import { upload } from './upload.middleware';
import { errorHandler } from './error-handler';

/**
 * F-P1-15 — multer hanya membatasi `fileSize`; jumlah dan ukuran FIELD teks tidak dibatasi, padahal multer menahan
 * semuanya di memori. Satu request terautentikasi dengan 200 field x 900KB (~176MB) sebelumnya diterima penuh.
 * Request multipart nyata ke Express app kecil, pola yang sama dengan `upload.middleware.spec.ts`.
 */
function buildTestApp() {
  const app = express();
  app.post('/upload', upload.single('file'), (req, res) => {
    res.status(200).json({ fields: Object.keys(req.body ?? {}).length, hasFile: !!req.file });
  });
  app.use(errorHandler);
  return app;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const withFile = (r: request.Test): request.Test =>
  r.attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });

jest.setTimeout(60_000);

describe('upload middleware — batas field teks dan jumlah file (F-P1-15)', () => {
  const app = buildTestApp();

  it('field teks kecil dalam batas (3 field) tetap diterima bersama file', async () => {
    let r = request(app).post('/upload');
    for (let i = 0; i < 3; i++) r = r.field(`meta${i}`, 'nilai-kecil');
    const res = await withFile(r);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ fields: 3, hasFile: true });
  });

  it('terlalu banyak field teks (6 > 5) ditolak 400', async () => {
    let r = request(app).post('/upload');
    for (let i = 0; i < 6; i++) r = r.field(`meta${i}`, 'x');
    const res = await withFile(r);

    expect(res.status).toBe(400);
  });

  it('satu field teks lebih dari 4KB ditolak 400', async () => {
    const res = await withFile(
      request(app)
        .post('/upload')
        .field('catatan', 'x'.repeat(4 * 1024 + 1))
    );

    expect(res.status).toBe(400);
  });

  it('SERANGAN MEMORI: 200 field x 900KB (~176MB) ditolak 400, bukan diterima penuh', async () => {
    let r = request(app).post('/upload');
    for (let i = 0; i < 200; i++) r = r.field(`f${i}`, 'x'.repeat(900 * 1024));
    const res = await withFile(r);

    expect(res.status).toBe(400);
  });

  it('dua file di field yang sama (files: 1) ditolak 400', async () => {
    const res = await request(app)
      .post('/upload')
      .attach('file', PNG, { filename: 'a.png', contentType: 'image/png' })
      .attach('file', PNG, { filename: 'b.png', contentType: 'image/png' });

    expect(res.status).toBe(400);
  });
});
