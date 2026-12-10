# P1 — Security Hardening: status temuan dan perbaikan

Dokumen ini mencatat temuan P1 yang sudah dikerjakan, dasar tiap keputusan, dan yang masih terbuka. Rincian teknis per
item ada di `CHANGELOG.md` (bagian "Keamanan"); hash commit sengaja tidak dicantumkan karena bergantung pada cara merge.

**Penting:** dokumen ini TIDAK menyatakan P1 selesai. Penutupan P1 butuh kriteria penerimaan yang disetujui dan bukti
verifikasinya (lihat "Yang belum terbukti").

## Temuan yang sudah diperbaiki

| ID | Tingkat | Ringkasan |
|---|---|---|
| F-P1-01 | — | Respons 500 generik di semua environment (dulu membocorkan detail error, termasuk baris Prisma, di non-production) |
| F-P1-02 | — | `X-Correlation-ID` dari klien divalidasi (allowlist) sebelum dipakai di log/header |
| F-P1-03 | High | Isolasi tenant pada route admin user (`users` tidak punya RLS) |
| F-P1-04 | Medium | Isolasi tenant pada `GET/DELETE /upload/:id` (`file_uploads` tidak punya RLS) |
| F-P1-05 | Low-Medium | Verifikasi integritas audit hanya untuk admin platform |
| F-P1-06 | Medium | Pengiriman webhook tidak mengikuti redirect |
| F-P1-07 | Low-Medium | SSRF guard: CGNAT, `192.0.0.0/24`, `198.18.0.0/15`, IPv6 pembungkus IPv4 (NAT64/6to4/Teredo) |
| F-P1-08 | Low | Log pengiriman webhook memuat host, bukan URL penuh |
| F-P1-09 | Low-Medium | Secret webhook tidak lagi plaintext di data job (Redis/dead-letter) |
| F-P1-10 | Medium | Webhook: koneksi dikunci ke alamat tervalidasi (anti DNS rebinding) |
| F-P1-11 | Low | SSO issuer: koneksi `openid-client` dikunci ke alamat tervalidasi |
| F-P1-12 | Medium | Rute kredensial dan akun hanya untuk sesi login (JWT), bukan API key |
| F-P1-13 | Medium | Scope API key ditegakkan di rute produk, event, webhook, upload |
| F-P1-14 | Medium | Ekstensi key upload dari tipe tervalidasi, bukan nama file client |
| F-P1-15 | Low-Medium | Batas field teks dan jumlah file multipart |
| A-01 | Info | Gate `audit:check`: advisory `GHSA-2756-j7rr-9464` (unzipper via exceljs) ditinjau dan diterima beralasan; kemudian digantikan override `unzipper` 0.12.4 (gerbang Trivy menolak penerimaan ini), entri allowlist dihapus |
| F-P1-16 | Low | Nama file asli dibersihkan; header multipart rusak dibalas 400 (bukan 500) |
| F-P1-17 | Low | Header keamanan untuk file dari provider lokal (dev) |
| F-P1-18 | Data correctness | Nama file non-ASCII dibaca sebagai UTF-8 (bukan latin1/mojibake); BUKAN temuan keamanan |

Seri SSO sebelumnya (diintegrasikan lewat PR #121–#125): S1 login CSRF binding (#122), S2 SSRF `issuerUrl` (#121),
S3 auto-link guards (#123), S4 normalisasi email (#124), S3b verified-email Google/GitHub (#125), serta pembatasan
self-join tenant (`tenants.self_signup_enabled`, default `false`).

## Catatan operasional saat deploy

- **F-P1-09:** job webhook lama di Redis/dead-letter masih memuat secret plaintext. Setelah deploy, kuras antrean
  `webhook-delivery` dan bersihkan job lama di `dead-letter`/`failed`. Varian `secret` (legacy) di tipe job ditandai
  `@deprecated`; hapus satu rilis kemudian.
- **F-P1-13:** scope key disimpan eksplisit saat key dibuat. Key lama tidak punya `product.delete`, `upload.read`,
  `upload.delete`, `webhook.manage`, sehingga mendapat 403 di rute terkait sampai key dibuat ulang.
- **F-P1-12:** API key tidak bisa lagi mengelola key lain (mis. rotasi key dari CI lewat API key).
- **F-P1-18:** nama file yang sudah tersimpan sebagai mojibake tidak diperbaiki otomatis.

## Yang belum terbukti di lingkungan nyata

Perbaikan di atas diverifikasi lewat unit/integrasi dengan Prisma dan Redis di-mock, plus verifikasi Jest di mesin
pengembang. Belum ada bukti untuk:

- webhook ke endpoint HTTPS nyata (SNI/TLS) dan SSO ke IdP HTTPS nyata dengan DNS pinning;
- isi job di Redis nyata (tidak ada `secret`, ada `encryptedSecret`);
- RLS di PostgreSQL nyata untuk perubahan terbaru (`npm run test:rls`);
- upload nyata ke S3.

## Utang yang diketahui (di luar perbaikan di atas)

- Verifikasi rantai audit global bersifat O(N) (kini hanya platform admin).
- `users` dan `file_uploads` tanpa RLS (dijaga guard aplikasi).
- CSP mengizinkan `'unsafe-inline'` (dibenarkan di komentar `src/app.ts`).
- Job webhook yang sudah antre tidak peka terhadap pencabutan endpoint.
- Pesan 403 S3/S3b belum menyebut endpoint `resend-verification`.
