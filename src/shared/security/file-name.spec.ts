import { MAX_ORIGINAL_NAME_LENGTH, sanitizeOriginalName } from './file-name';

describe('sanitizeOriginalName (F-P1-16)', () => {
  it('nama biasa tidak berubah (termasuk Unicode yang sah)', () => {
    expect(sanitizeOriginalName('foto-produk.png')).toBe('foto-produk.png');
    expect(sanitizeOriginalName('laporan Q3 2026.pdf')).toBe('laporan Q3 2026.pdf');
    expect(sanitizeOriginalName('café-日本語.png')).toBe('café-日本語.png');
  });

  it('membuang karakter kontrol, pemisah baris/paragraf, dan karakter format (bidi override, zero-width)', () => {
    expect(sanitizeOriginalName('a\u0001b\u001b[31mc.png')).toBe('ab[31mc.png');
    expect(sanitizeOriginalName('baris1\u2028baris2\u2029baris3.png')).toBe(
      'baris1baris2baris3.png'
    );
    expect(sanitizeOriginalName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
    expect(sanitizeOriginalName('a\u200Bb\u2066c\u2069.png')).toBe('abc.png');
    expect(sanitizeOriginalName('a\r\nInjected: log line.png')).toBe('aInjected: log line.png');
  });

  it('hanya mengambil segmen terakhir path (slash dan backslash)', () => {
    expect(sanitizeOriginalName('../../etc/passwd.png')).toBe('passwd.png');
    expect(sanitizeOriginalName('C:\\Users\\x\\evil.png')).toBe('evil.png');
  });

  it('nama kosong atau hanya titik/karakter terbuang -> "file"', () => {
    expect(sanitizeOriginalName('')).toBe('file');
    expect(sanitizeOriginalName('..')).toBe('file');
    expect(sanitizeOriginalName('\u202E\u200B')).toBe('file');
    expect(sanitizeOriginalName('///')).toBe('file');
  });

  it('terlalu panjang: dipotong ke batas dan ekstensi pendek dipertahankan', () => {
    const out = sanitizeOriginalName(`${'a'.repeat(5000)}.png`);

    expect(Array.from(out).length).toBe(MAX_ORIGINAL_NAME_LENGTH);
    expect(out.endsWith('.png')).toBe(true);
  });

  it('terlalu panjang tanpa ekstensi pendek: dipotong saja; dihitung per code point', () => {
    expect(Array.from(sanitizeOriginalName('a'.repeat(1000))).length).toBe(
      MAX_ORIGINAL_NAME_LENGTH
    );
    const emoji = sanitizeOriginalName('😀'.repeat(1000));
    expect(Array.from(emoji).length).toBe(MAX_ORIGINAL_NAME_LENGTH);
    expect(emoji).not.toContain('\uFFFD');
  });
});
