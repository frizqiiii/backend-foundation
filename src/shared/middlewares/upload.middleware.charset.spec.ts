import express from 'express';
import request from 'supertest';
import { upload } from './upload.middleware';
import { sanitizeOriginalName } from '../security/file-name';

/**
 * F-P1-18 — nama file non-ASCII harus sampai ke aplikasi utuh (UTF-8), bukan sebagai mojibake latin1. Memakai multer
 * sungguhan; ini masalah KETEPATAN DATA (bukan keamanan), dipisah dari F-P1-16.
 */
const app = express();
app.post('/u', upload.single('file'), (req, res) => {
  res.json({ name: req.file?.originalname });
});
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const send = (filename: string) =>
  request(app).post('/u').attach('file', PNG, { filename, contentType: 'image/png' });

describe('upload middleware — charset nama file (F-P1-18)', () => {
  it.each([
    'café-日本語.png',
    'laporan-bulan-Désember.png',
    'тест-файл.png',
    'emoji-😀.png',
    'ascii-biasa.png',
  ])('%s sampai utuh, tidak menjadi mojibake', async (name) => {
    const res = await send(name);

    expect(res.status).toBe(200);
    expect(res.body.name).toBe(name);
  });

  it('nama non-ASCII tetap utuh setelah pembersihan F-P1-16', async () => {
    const res = await send('café-日本語.png');

    expect(sanitizeOriginalName(res.body.name)).toBe('café-日本語.png');
  });

  it('pemisah baris U+2028 kini tiba sebagai U+2028 asli dan dibuang pembersih (bukan menyamar sebagai mojibake)', async () => {
    const res = await send('baris1 baris2.png');

    expect(res.body.name).toBe('baris1 baris2.png');
    expect(sanitizeOriginalName(res.body.name)).toBe('baris1baris2.png');
  });
});
