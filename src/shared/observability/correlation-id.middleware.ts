import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { runWithCorrelationId } from './correlation-id';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

/**
 * F-P1-02: header ini dikontrol sepenuhnya oleh pemanggil, tetapi nilainya
 * masuk ke SETIAP baris log, header respons, dan job queue. Tanpa batasan,
 * klien bisa menyisipkan ID ribuan karakter (membengkakkan log di tiap
 * baris) atau karakter kontrol/spasi/penanda format log (memalsukan
 * baris log, mengacaukan pencarian). Hanya ID yang berbentuk token wajar
 * (UUID, ULID, ID gateway) yang dipakai ulang; selebihnya diganti UUID baru
 * — tanpa menolak request, sehingga klien yang salah kirim tetap terlayani.
 */
const SAFE_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Correlation ID Middleware (Phase 13) — dipasang SEDINI mungkin di
 * `app.ts` (sebelum `pinoHttp`, supaya `genReqId` pino-http bisa
 * memakai correlation ID yang sama — lihat wiring di `app.ts`).
 *
 * Kalau caller SUDAH mengirim `X-Correlation-ID` (mis. gateway/proxy
 * di depan aplikasi, atau service lain yang meneruskan ID dari
 * request upstream-nya), ID tersebut DIPAKAI ULANG — bukan diganti
 * dengan yang baru. Ini yang membuat penelusuran lintas-service
 * mungkin: satu ID yang sama mengalir dari ujung ke ujung, bukan
 * berganti-ganti di setiap loncatan.
 */
export function correlationIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers[CORRELATION_ID_HEADER];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const correlationId =
    candidate && SAFE_CORRELATION_ID.test(candidate) ? candidate : crypto.randomUUID();

  res.setHeader(CORRELATION_ID_HEADER, correlationId);
  runWithCorrelationId(correlationId, () => next());
}
