import multer from 'multer';
import { BadRequestError } from '../utils/http-error';

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_TEXT_FIELDS = 5;
const MAX_TEXT_FIELD_BYTES = 4 * 1024; // 4KB per field teks

/**
 * Tipe file yang diizinkan — gambar umum + PDF, sesuai batasan yang
 * diminta (#5). Dicek lewat `mimetype` yang dikirim client; ini bukan
 * jaminan kriptografis (mimetype bisa dipalsukan), tapi cukup untuk
 * menyaring kesalahan/upload iseng di titik masuk paling awal.
 * Validasi konten sebenarnya (magic bytes) bisa ditambahkan di
 * `UploadService` jika threat model aplikasi butuh jaminan lebih kuat.
 */
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

/**
 * `memoryStorage()` — file TIDAK PERNAH ditulis ke disk lokal server,
 * hanya dipegang sebagai `Buffer` di memori (`req.file.buffer`) lalu
 * langsung di-stream ke S3 oleh `UploadService`. Cocok untuk file
 * kecil (dibatasi 5MB di bawah); untuk file jauh lebih besar,
 * pertimbangkan `multer-s3` (upload streaming langsung tanpa buffer
 * penuh di memori) sebagai optimasi lanjutan.
 */
const storage = multer.memoryStorage();

// `defParamCharset` didukung multer >= 1.4.5 / busboy 1.x tetapi belum ada di `@types/multer`.
const uploadOptions: multer.Options & { defParamCharset: 'utf8' } = {
  storage,
  // F-P1-18 — multer/busboy membaca parameter header (nama file) sebagai latin1 secara default, sehingga nama UTF-8
  // seperti `café-日本語.png` tersimpan sebagai mojibake (`cafÃ©-...`). Browser modern dan curl mengirim UTF-8 mentah.
  defParamCharset: 'utf8',
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    // F-P1-15 — SEBELUM ini hanya `fileSize` yang dibatasi; jumlah/ukuran FIELD teks tidak, dan multer menahan semuanya
    // di memori (terbukti: satu request dengan 200 field x 900KB ~176MB diterima penuh). Endpoint ini hanya membaca
    // field `file`, jadi field teks dibuat sempit: sedikit dan kecil, cukup untuk klien yang menyertakan metadata ringan.
    files: 1,
    fields: MAX_TEXT_FIELDS,
    fieldSize: MAX_TEXT_FIELD_BYTES,
    parts: MAX_TEXT_FIELDS + 1, // field teks + 1 file
    headerPairs: 20,
  },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(new BadRequestError(`Tipe file ${file.mimetype} tidak diizinkan. Hanya image/pdf.`));
      return;
    }
    callback(null, true);
  },
};

export const upload = multer(uploadOptions);
