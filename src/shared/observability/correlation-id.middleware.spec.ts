import type { Request, Response, NextFunction } from 'express';
import { correlationIdMiddleware, CORRELATION_ID_HEADER } from './correlation-id.middleware';
import { getCorrelationId } from './correlation-id';

function createMockReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

function createMockRes(): Response & { setHeader: jest.Mock } {
  return { setHeader: jest.fn() } as unknown as Response & { setHeader: jest.Mock };
}

describe('correlationIdMiddleware', () => {
  it('MENGHASILKAN correlation ID baru kalau tidak ada header masuk', () => {
    const req = createMockReq();
    const res = createMockRes();
    let observed: string | undefined;
    const next: NextFunction = jest.fn(() => {
      observed = getCorrelationId();
    });

    correlationIdMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(observed).toEqual(expect.any(String));
    expect(res.setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, observed);
  });

  it('MEMAKAI ULANG correlation ID dari header masuk (bukan membuat yang baru)', () => {
    const req = createMockReq({ [CORRELATION_ID_HEADER]: 'upstream-req-id-123' });
    const res = createMockRes();
    let observed: string | undefined;
    const next: NextFunction = jest.fn(() => {
      observed = getCorrelationId();
    });

    correlationIdMiddleware(req, res, next);

    expect(observed).toBe('upstream-req-id-123');
    expect(res.setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'upstream-req-id-123');
  });

  it('context tidak lagi terbaca setelah middleware selesai (di luar next())', () => {
    const req = createMockReq({ [CORRELATION_ID_HEADER]: 'upstream-req-id-123' });
    const res = createMockRes();
    const next: NextFunction = jest.fn();

    correlationIdMiddleware(req, res, next);

    expect(getCorrelationId()).toBeUndefined();
  });

  describe('F-P1-02 — header masuk yang tidak aman diganti UUID baru (request tetap diproses)', () => {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    function run(value: string): string | undefined {
      const req = createMockReq({ [CORRELATION_ID_HEADER]: value });
      const res = createMockRes();
      let observed: string | undefined;
      const next: NextFunction = jest.fn(() => {
        observed = getCorrelationId();
      });
      correlationIdMiddleware(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(res.setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, observed);
      return observed;
    }

    it.each([
      ['terlalu panjang (129 karakter)', 'a'.repeat(129)],
      ['mengandung spasi', 'abc def'],
      ['mengandung newline (log forging)', 'abc\n{"level":"fatal"}'],
      ['mengandung tanda kutip/kurung', '{"x":"y"}'],
      ['karakter kontrol', 'abc\u0007'],
      ['non-ASCII', 'idé-ключ'],
    ])('%s -> diganti UUID baru', (_label, value) => {
      const observed = run(value);

      expect(observed).not.toBe(value);
      expect(observed).toMatch(UUID_RE);
    });

    it.each([
      ['UUID', '3f2b8c1e-9a4d-4e57-8b6a-1c2d3e4f5a6b'],
      ['ULID', '01ARZ3NDEKTSV4RRFFQ69G5FAV'],
      ['berisi titik/titik dua/garis bawah', 'gw.edge:req_42-a'],
      ['tepat 128 karakter', 'a'.repeat(128)],
    ])('%s -> dipakai ulang apa adanya', (_label, value) => {
      expect(run(value)).toBe(value);
    });

    it('string kosong -> UUID baru', () => {
      expect(run('')).toMatch(UUID_RE);
    });
  });
});
