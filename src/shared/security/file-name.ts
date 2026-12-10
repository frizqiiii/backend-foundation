/**
 * F-P1-16 — nama file asli dari client adalah INPUT TAK DIPERCAYA yang disimpan di database, ikut ke deskripsi log
 * aktivitas, dan dikembalikan di respons API. Sebelumnya dipakai apa adanya: sampai ±16KB, bisa memuat pemisah baris
 * (`U+2028`), karakter format (bidi override `U+202E` yang membalik tampilan `fdp.exe` menjadi `exe.pdf`), dan potongan
 * path. Fungsi ini menormalkannya menjadi teks tampilan yang aman. Nama ini HANYA metadata: key penyimpanan dibentuk
 * dari UUID dan tipe tervalidasi (F-P1-14), bukan dari sini.
 */
export const MAX_ORIGINAL_NAME_LENGTH = 255;
const FALLBACK_NAME = 'file';
const KEEP_EXTENSION_CHARS = 16;

// Cc = kontrol, Cf = format (zero-width, bidi override/isolate), Zl/Zp = pemisah baris/paragraf.
const UNSAFE_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export function sanitizeOriginalName(raw: string): string {
  const lastSegment = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = lastSegment.replace(UNSAFE_CHARS, '').replace(/\s+/g, ' ').trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return FALLBACK_NAME;

  const chars = Array.from(cleaned); // per code point, bukan per UTF-16 unit
  if (chars.length <= MAX_ORIGINAL_NAME_LENGTH) return cleaned;

  // Terlalu panjang: potong bagian tengah nama, pertahankan ekstensi pendek di ujung supaya tipe file tetap terbaca.
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 && cleaned.length - dot <= KEEP_EXTENSION_CHARS ? cleaned.slice(dot) : '';
  const extLength = Array.from(ext).length;
  return chars.slice(0, MAX_ORIGINAL_NAME_LENGTH - extLength).join('') + ext;
}
