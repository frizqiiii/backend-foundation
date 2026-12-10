import express from 'express';
import request from 'supertest';
import { upload } from '../../shared/middlewares/upload.middleware';
import { errorHandler } from '../../shared/middlewares/error-handler';
import { UploadController } from './upload.controller';
import type { UploadService } from './upload.service';
import type { ActivityService } from '../activity/activity.service';
import { UploadService as RealUploadService } from './upload.service';
import type { UploadRepository } from './upload.repository';

jest.mock('../../shared/integrations/storage', () => ({
  objectStorageProvider: {
    upload: async ({ key }: { key: string }) => ({ url: `https://s/${key}` }),
  },
}));

/**
 * F-P1-16 — nama file hostile. Memakai multer + error handler SUNGGUHAN (bukan mock) untuk kasus header rusak, dan
 * controller sungguhan dengan service dipalsukan untuk memastikan log aktivitas memakai nama yang sudah dibersihkan.
 */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('upload — nama file hostile (F-P1-16)', () => {
  const app = express();
  app.post('/u', upload.single('file'), (req, res) => {
    res.json({ received: req.file?.originalname.length });
  });
  app.use(errorHandler);

  it('nama berisi karakter kontrol -> 400 (bukan 500)', async () => {
    const res = await request(app)
      .post('/u')
      .attach('file', PNG, { filename: 'x\u0001\u001b[31mred.png', contentType: 'image/png' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Upload gagal');
  });

  it('nama file ekstrem panjang (60KB) -> 400 (bukan 500)', async () => {
    const res = await request(app)
      .post('/u')
      .attach('file', PNG, { filename: `${'a'.repeat(60_000)}.png`, contentType: 'image/png' });

    expect(res.status).toBe(400);
  });

  it('nama normal tetap 200', async () => {
    const res = await request(app)
      .post('/u')
      .attach('file', PNG, { filename: 'normal.png', contentType: 'image/png' });

    expect(res.status).toBe(200);
  });

  it('nama yang DISIMPAN ke database sudah dibersihkan dan dipotong', async () => {
    const created: Array<Record<string, unknown>> = [];
    const repo = {
      create: async (d: Record<string, unknown>) => {
        created.push(d);
        return { id: 'r', ...d };
      },
    } as unknown as UploadRepository;

    await new RealUploadService(repo).uploadFile(
      { buffer: PNG, mimetype: 'image/png', originalname: `${'a'.repeat(5000)}\u202E\u2028.png` },
      'u1'
    );

    const stored = created[0].originalName as string;
    expect(Array.from(stored).length).toBeLessThanOrEqual(255);
    expect(stored).not.toMatch(/[\u202E\u2028]/);
    expect(stored.endsWith('.png')).toBe(true);
  });

  it('log aktivitas memakai nama yang sudah dibersihkan, bukan nama mentah', async () => {
    const uploadService = {
      uploadFile: jest.fn().mockResolvedValue({ id: 'f1', url: 'u', key: 'k' }),
    } as unknown as UploadService;
    const activityService = { logFileUpload: jest.fn() } as unknown as ActivityService;
    const controller = new UploadController(uploadService, activityService);
    const req = {
      file: {
        buffer: PNG,
        mimetype: 'image/png',
        size: 8,
        originalname: '../x\u2028y\u202Efdp.png',
      },
      user: { id: 'u1' },
      ip: '10.0.0.1',
      get: jest.fn().mockReturnValue('curl'),
    } as never;
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as never;

    await controller.uploadSingle(req, res);

    const [description, , metadata] = (activityService.logFileUpload as jest.Mock).mock.calls[0];
    expect(description).toBe('User mengupload file "xyfdp.png"');
    expect(metadata.originalname).toBe('xyfdp.png');
  });
});
