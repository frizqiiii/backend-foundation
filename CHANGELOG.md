# Changelog

Semua perubahan penting pada project ini dicatat di sini. Format mengikuti
[Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/); pembagian
"breaking" vs "aditif" untuk API publik mengikuti `docs/api-versioning.md`
(bagian 2.1) — perubahan aditif tetap di `/api/v1` dan dicatat di sini, perubahan
breaking butuh versi mayor baru.

Belum ada rilis bertag; seluruh perubahan di bawah ada di **[Belum dirilis]**.
Ringkasan ini disusun per item roadmap (Fase 2 dan sesudahnya); riwayat commit
per commit ada di `git log`. Tidak semua item tercatat dengan detail yang sama —
untuk rincian teknis dan batasannya, buka dokumen yang disebutkan di tiap baris.

## [Belum dirilis]

### Ditambahkan
- **Kirim ulang email verifikasi: `POST /api/v1/auth/resend-verification`** (`{"email": "..."}`): login SSO/Google/GitHub
  menolak akun lokal yang belum terverifikasi (S3/S3b) dan menyuruh pengguna memverifikasi emailnya, tetapi tidak ada
  cara meminta email verifikasi baru. Endpoint publik ini mencabut token verifikasi lama dan mengirim satu email baru
  kalau akun ada dan belum terverifikasi. Respons selalu 200 dengan pesan yang sama (email tidak terdaftar, sudah
  terverifikasi, atau terkirim tidak bisa dibedakan: anti user-enumeration, sama seperti `forgot-password`). Dibatasi
  `authRateLimiter` (10 request/15 menit per IP); belum ada batas per akun, jadi satu alamat masih bisa dikirimi email
  berulang dari banyak IP (batas yang sama dengan `forgot-password`).
- **URL role backup lewat `.env.backup`** (#107): `deploy/scripts/backup-db.sh` membaca `BACKUP_DATABASE_URL` dari file
  terpisah dari `.env` aplikasi, sehingga deploy lewat SSH bisa menemukannya tanpa export manual. Environment tetap
  didahulukan. File yang akan dibaca harus tidak bisa diakses grup/user lain dan memuat nilainya; kalau tidak, backup
  berhenti. Batas: user OS yang sama tetap bisa membacanya. Setup: `deploy/README.md` §6.
- **E2E terhadap stack Compose** (`npm run test:e2e:compose`, `scripts/e2e-compose.mjs`): 16 asersi lewat HTTP terhadap
  database sungguhan di bawah role non-superuser, mengunci hasil probe S1 (header tenant terikat identitas), R15 (produk
  per tenant), R20b (eventTypes webhook), R22 (tipe export tanpa tenant) dan R23 (API key tanpa header). Berbeda dari
  `npm run test:rls` yang menguji repository, ini menguji rantai middleware. Dijalankan manual setelah
  `docker compose up -d`, dan sekarang juga job wajib di CI (`e2e-compose`, membangun stack Compose, migrate + seed). Skrip menunggu `/health` sampai 200 (default 90 detik,
  `E2E_WAIT_SECONDS`) sebelum mulai: tanpa itu, dijalankan tepat setelah `down` + `up -d` ia gagal "tidak terjangkau"
  karena aplikasi masih start.
- **Multi-tenancy Row-Level Security** di level database (item 2.1): isolasi tenant
  ditegakkan Postgres, bukan hanya kode aplikasi; ada jalur test terpisah
  (`npm run test:rls`).
- **Audit log tak-terubah** berbasis hash-chain (item 2.2) — `docs/audit-log-immutability.md`.
- **Kebijakan retensi data dan penghapusan data user** ala GDPR (item 2.3) —
  `docs/data-retention-policy.md`.
- **Secrets management** dengan sinkronisasi dari Vault (item 2.4) —
  `docs/secrets-management.md`.
- **SBOM dan penandatanganan image** (item 2.5) — `docs/sbom-and-signing.md`.
- **SSO enterprise** berbasis OIDC per tenant.
- **Drill Disaster Recovery** (item 2.6), **chaos engineering** untuk Redis (item 2.7),
  **deployment blue-green/canary** (item 2.8), dan **audit HPA** (item 2.9) — dokumennya
  masing-masing ada di `docs/`.
- **API Gateway edge**: kuota per API key partner (item 2.10) — `docs/api-gateway.md`.
- **Rate limit per-tier/plan** (item 2.11): kolom `Tenant.plan`
  (`FREE`/`PRO`/`ENTERPRISE`, default `PRO`), kuota per-tenant dan per-API-key mengikuti
  plan, dan endpoint `PATCH /api/v1/tenants/:id/plan` (butuh `tenant.manage`) —
  `docs/rate-limit-tiers.md`. Migration `20260919000000_tenant_plan_rate_limit_tiers`.
- **Dokumentasi strategi versioning API** (item 2.12) — `docs/api-versioning.md`.
- **i18n pesan respons API** (item 2.13): field `message` (error, sukses, dan pesan validasi) mengikuti
  `Accept-Language` — `id` (default, perilaku lama tidak berubah) dan `en`. Respons kini membawa
  `Content-Language` dan `Vary: Accept-Language`. Katalog terjemahan dijaga oleh test kelengkapan yang
  gagal kalau ada pesan tanpa terjemahan — `docs/i18n.md`.
- **Workflow `mutation.yml`**: mutation testing penuh mingguan, terpisah dari CI utama
  dan tidak memblokir PR (item 3.5).
- `CODEOWNERS` (item 3.2) dan berkas `CHANGELOG.md` ini (item 3.4).
- **Endpoint suspend/reaktivasi tenant** `PATCH /api/v1/tenants/:id/status` (`ACTIVE`/`SUSPENDED`, temuan T3),
  tercatat di audit log dan membersihkan cache. Temuan penting: jalur autentikasi API key **tidak pernah mengecek
  status tenant** (hanya `tenantMiddleware` lewat header `X-Tenant-ID`, yang tidak pernah dikirim jalur API key),
  jadi tenant yang di-suspend tetap bisa dipakai partner lewat API key. Kini dicek sedini mungkin dan **fail-closed**
  — `docs/tenant-status-suspension.md`.
- **Override kuota rate limit per API key** `PATCH /api/v1/api-keys/:id/rate-limit-override` (temuan T4, permission
  baru `api-key.manage`), kolom `ApiKey.rateLimitOverridePerMinute` — migration
  `20260923000000_api_key_rate_limit_override`.
- **Smoke test runtime image di CI** (hanya `pull_request`): langkah `docker-build-and-scan` kini menjalankan image
  hasil build dan memuat modul native `bcrypt`. Sebelumnya build, scan Trivy, SBOM, dan signing semuanya lolos untuk
  image yang tidak bisa dijalankan.
- **Role aplikasi PostgreSQL terpisah dari superuser** untuk stack Compose: `deploy/postgres/01-app-role.sh`,
  variabel `DB_ADMIN_PASSWORD` (wajib di `docker-compose.prod.yml`), dan `docs/postgres-roles.md` (termasuk jalur
  migrasi untuk volume yang sudah ada).
- Variabel `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `APP_HOST_PORT` untuk `docker-compose.yml` (dev).
- **Webhook kini benar-benar dipicu** (R20, #63): `ProductService` dan `EventService` memicu `product.created`,
  `product.upgraded`, `product.deleted`, `event.created`, `event.updated`, dan `event.deleted`. Payload sama dengan
  response API (untuk event hapus hanya `{ id }`). Konstanta di `src/modules/webhooks/webhook.events.ts`.

- **Dokumentasi direkonsiliasi dengan implementasi** (2026-12-09): `docs/owasp-asvs-checklist.md` butir 1.9 kini
  menyebut RLS di 5 tabel (sebelumnya "BELUM row-level security"), menambah baris 4.4, 4.5 dan bagian V12 (upload dan
  SSRF); `docs/tenant-migration-strategy.md` mendapat catatan pembaruan RLS; `PRODUCTION_ROADMAP.md` dan
  `PRODUCTION_CHECKLIST.md` (legacy, semula hampir semua `[ ]`) disesuaikan; dokumen baru
  `docs/p1-security-hardening-status.md` memuat status F-P1-01 sampai F-P1-18 dan catatan deploy.

### Diubah
- **Mutation testing mingguan dibatasi 2 proses** (#110, `.github/workflows/mutation.yml`): `npx stryker run
  --concurrency 2`, `timeout-minutes: 150`. Run dengan 4 proses kehabisan memori (`avail` di bawah 1 GB lalu satu proses
  di-SIGKILL); satu run dengan 2 proses hijau (40 menit, `avail` terendah ~4,3 GB). Akar penyebab belum terbukti dan satu
  run belum cukup membuktikan stabil jangka panjang.
- **GitHub Actions di `ci.yml` (Dependabot)** (#111, #112): `anchore/sbom-action/download-syft` 0.24.4 dan
  `sigstore/cosign-installer` 4.1.4. SHA yang di-pin cocok dengan tag resmi.
- **Batas coverage dinaikkan mendekati angka nyata** (`jest.config.ts`): statements 90 menjadi 96, branches 84 menjadi 88,
  functions 86 menjadi 95, lines 90 menjadi 96 (angka nyata 97.89 / 90.42 / 97.31 / 98.16). Batas lama terlalu longgar:
  cakupan bisa turun sekitar 6 sampai 11 poin tanpa CI merah.
- Kuota per-tenant dan per-API-key tidak lagi satu angka flat: sekarang bergantung plan
  tenant. Tier `PRO` (default, dan fallback untuk plan tak dikenal) memakai angka flat
  lama, jadi tenant yang sudah ada tidak terpengaruh.
- `createRateLimiter` menerima `max` berupa fungsi per-request dan opsi
  `skipSuccessfulRequests`/`requestWasSuccessful`.
- `ApiKeyService.authenticate` kini juga mengembalikan `tenantId`.
- Skor mutation testing dinaikkan menjadi **≈96,86%** pada run penuh terakhir (431 mutant, 13 survivor). Seluruh
  37 survivor dari run sebelumnya ditriase satu per satu dengan bukti nyata dan dicatat di
  `docs/mutation-survivors.md` (bug nyata diperbaiki dengan mutasi manual sebagai bukti; equivalent mutant dibuktikan
  empiris; sisanya didokumentasikan). Angka dihitung dari `mutation.json`: terdeteksi (killed + timeout) dibagi mutan valid.
- **Runtime naik dari Node 20 ke Node 24**: `Dockerfile` (`node:24-alpine`), `ci.yml`, `mutation.yml`, dan panduan
  VPS. Node 20 sudah melewati akhir masa dukungan (30 April 2026). Terverifikasi: image build di Alpine, binding
  `bcrypt`, dan server production start dengan database dan Redis; peringatan AWS SDK soal versi Node hilang.
- `package.json` memuat `allowScripts: {"bcrypt@5.1.1": true}` agar npm ≥ 12 (yang memblokir install script secara
  bawaan) tetap membangun binding native `bcrypt`.
- **`docker-compose.prod.yml` kini menolak start tanpa `DB_ADMIN_PASSWORD`** (superuser PostgreSQL, terpisah dari
  `DB_PASSWORD` milik role aplikasi). Deployment yang sudah ada perlu menambahkannya di `.env`.
- **Export tipe `AUDIT_LOG`, `SYSTEM_STATISTICS`, dan `DAILY_ACTIVE_USERS` kini ditolak (403) untuk request ber-tenant**
  (R22, #61): sumber datanya (`audit_logs`, `file_uploads`) belum punya kolom `tenant_id`, jadi hasilnya tidak bisa
  dibatasi per tenant. Export tipe lain tidak berubah.
- **Statistik dashboard, analytics, dan reporting kini dibatasi ke tenant request** (R21, #60); sebelumnya tidak
  dibatasi per tenant. Mode lintas tenant ("platform") hanya untuk `ADMIN` tanpa tenant. Bagian yang tidak punya
  `tenant_id` (audit log, upload) ditolak atau bernilai kosong (N/A) di mode tenant.
- **Daftar produk dengan tenant aktif dibaca dari primary di dalam transaksi request, tidak lagi dari read-replica**
  (R15, #62): replica tidak bisa ikut transaksi yang membawa `app.tenant_id`. Tanpa tenant, jalur lama tidak berubah.
- `WebhookRepository.findActiveByEventType(eventType)` tidak lagi menerima parameter `tenantId` (R20): tenant selalu
  diambil dari konteks request.
- **`POST /api/v1/webhooks` kini menolak (422) `eventTypes` di luar daftar yang dipicu aplikasi** (R20b): `product.created`,
  `product.upgraded`, `product.deleted`, `event.created`, `event.updated`, `event.deleted`. Sebelumnya nama bebas,
  sehingga salah ketik tersimpan dan tidak pernah cocok dengan event mana pun. Endpoint yang sudah terdaftar tidak
  diubah. Daftar juga tampil sebagai `enum` di OpenAPI.

### Keamanan
- **Dependensi: unzipper dipaksa ke 0.12.4 lewat `overrides`** (CVE-2026-59972 / GHSA-2756-j7rr-9464, Zip Slip; gerbang
  Trivy pada image menandainya HIGH). `exceljs` 4.4.0 mengikat `unzipper ^0.10.11`, jadi tidak bisa diperbaiki dengan
  upgrade exceljs. Diuji di sandbox (BELUM di CI): exceljs 4.4.0 + unzipper 0.12.4 bisa `writeBuffer`, `xlsx.load`, dan
  membaca stream; `npm audit` tidak lagi menandai unzipper. Entri allowlist A-01 untuk advisory ini dihapus karena sudah
  tidak berlaku. Kode aplikasi tetap hanya menulis XLSX (dikunci `exceljs-write-only.spec.ts`). Wajib: `npm install`
  untuk memperbarui `package-lock.json`.
- **Upload: nama file non-ASCII tidak lagi menjadi mojibake** (F-P1-18, masalah ketepatan data, bukan keamanan): multer
  membaca parameter header (nama file) sebagai latin1 secara default, jadi `café-日本語.png` tersimpan sebagai
  `cafÃ©-æ¥æ¬èª.png` (terbukti dengan multer sungguhan; nama ASCII tidak terpengaruh). Kini `upload.middleware.ts` memakai
  `defParamCharset: 'utf8'` (opsi native multer 2.x, tanpa dependensi baru; tipenya diperluas lokal karena belum ada di
  `@types/multer`). Trade-off: klien lama yang mengirim nama file mentah berenkode latin1 (bukan UTF-8) akan terbaca
  salah; browser modern, curl, dan HTTP client umum mengirim UTF-8. Nama yang sudah tersimpan sebagai mojibake TIDAK
  diperbaiki otomatis.
- **Provider lokal: header keamanan untuk file upload** (F-P1-17, Low, defense-in-depth): rute `/local-uploads`
  (`OBJECT_STORAGE_PROVIDER=local`, hanya development) menyajikan file upload user lewat `express.static` tanpa header
  khusus. Kini setiap file membawa `X-Content-Type-Options: nosniff` dan `Content-Security-Policy: default-src 'none';
  sandbox`, dan semua yang bukan gambar (`jpg/png/gif/webp`) dipaksa `Content-Disposition: attachment`. Gambar tetap inline
  supaya `<img>` berfungsi. Lapisan tambahan di atas F-P1-14 (ekstensi dari tipe tervalidasi); tidak ada perubahan di S3.
- **Upload: nama file asli dibersihkan dan header multipart rusak dibalas 400** (F-P1-16, Low): `originalname` dari client
  disimpan, masuk deskripsi log aktivitas, dan dikembalikan apa adanya. Terbukti dengan multer sungguhan: nama sampai
  ~16KB diterima dan disimpan; pemisah baris `U+2028` dan karakter format (mis. bidi override `U+202E` yang membuat
  `fdp.exe` tampak `exe.pdf`) lolos; dan nama berisi karakter kontrol membuat busboy melempar `Malformed part header`
  yang jatuh ke **500** padahal itu kesalahan client. Kini `sanitizeOriginalName` (`src/shared/security/file-name.ts`)
  membuang karakter kontrol/format/pemisah baris, hanya mengambil segmen terakhir path, dan memotong ke 255 code point
  dengan ekstensi pendek dipertahankan; dipakai untuk nilai yang disimpan DAN log aktivitas. Error handler memetakan
  `Malformed part header` ke 400. Key penyimpanan tidak terpengaruh (UUID + tipe tervalidasi, F-P1-14). Nama dengan
  karakter non-ASCII masih bisa tersimpan sebagai mojibake karena multer membaca nama file sebagai latin1; itu masalah
  terpisah dan belum diubah.
- **Gate audit dependensi: GHSA-2756-j7rr-9464 (unzipper) ditinjau dan diterima** (A-01, Info untuk eksploit, tetapi
  `npm run audit:check` gagal di CI): advisory Zip Slip `unzipper <=0.12.3` muncul lewat `exceljs` 4.4.0. exceljs 4.4.0
  adalah rilis terbaru dan mengikat `unzipper ^0.10`, jadi upgrade bukan jalan keluar. Di exceljs, unzipper hanya di-require
  oleh pembaca XLSX streaming (`lib/stream/xlsx/workbook-reader.js`, tanpa `Extract`/`Open`), dan aplikasi hanya MENULIS
  XLSX (`src/shared/utils/export.ts`: `writeBuffer`). Dicatat di `scripts/npm-audit-allowlist.json` dengan alasan teknis
  dan `reviewBy` 2027-03-01. Spec baru `exceljs-write-only.spec.ts` gagal kalau kode di `src/` mulai membaca XLSX, supaya
  allowlist ditinjau ulang. Tidak ada perubahan perilaku aplikasi.
- **Upload: field teks multipart kini dibatasi** (F-P1-15, Low-Medium): multer hanya membatasi `fileSize`, sedangkan
  jumlah dan ukuran field teks tidak dibatasi dan semuanya ditahan di memori. Satu request terautentikasi dengan 200 field
  x 900KB (~176MB) sebelumnya diterima penuh (terbukti dengan multer sungguhan). Batas baru di `upload.middleware.ts`:
  `files: 1`, `fields: 5`, `fieldSize: 4KB`, `parts: 6`, `headerPairs: 20`. Endpoint hanya membaca field `file`; klien
  yang mengirim lebih dari 5 field teks atau field > 4KB sekarang mendapat 400.
- **Upload: ekstensi key penyimpanan berasal dari tipe tervalidasi, bukan nama file client** (F-P1-14, Medium): key
  dibentuk `uploads/<uuid>` + `path.extname(originalname)`. File ber-magic PNG bernama `evil.html` tersimpan sebagai
  `.html`; provider lokal (`OBJECT_STORAGE_PROVIDER=local`, untuk development) menyajikan Content-Type dari ekstensi,
  sehingga file itu tampil sebagai `text/html` dan `<script>` di dalamnya dieksekusi browser pada origin aplikasi
  (terbukti dengan service + provider lokal + `express.static` sungguhan). Kini ekstensi dipetakan dari mimetype yang
  sudah lolos validasi magic bytes (`.jpg/.png/.gif/.webp/.pdf`); nama asli tetap disimpan hanya sebagai metadata. Untuk
  S3 dampaknya lebih kecil (ContentType diset eksplisit), tapi key yang dikendalikan client tetap dihapus. File lama
  yang sudah tersimpan dengan ekstensi bermasalah TIDAK diubah.
- **Scope API key kini ditegakkan di rute produk, event, webhook dan upload** (F-P1-13, Medium): `POST /products`,
  `PATCH /products/:id/upgrade`, `DELETE /products/:id`, `PATCH|DELETE /events/:id`, `POST|GET|DELETE /webhooks` dan
  `GET|DELETE /upload/:id` hanya dijaga `authMiddleware`, sehingga key ber-scope sempit (mis. hanya `event.read`) bisa
  menulis, menghapus, dan mendaftarkan webhook dengan hak penuh pemiliknya. Middleware baru `requireApiKeyScope(permission)`
  hanya memeriksa scope key; sesi JWT tidak berubah (rute ini sengaja terbuka untuk semua role, jadi `requirePermission`
  tidak dipakai agar USER tetap bisa membuat webhook). Permission baru: `product.delete`, `upload.read`, `upload.delete`,
  `webhook.manage`. **Dampak pada key yang sudah ada:** scope disimpan eksplisit saat key dibuat, jadi key lama TIDAK punya
  scope baru itu dan akan 403 di `DELETE /products/:id`, `GET|DELETE /upload/:id` dan seluruh `/webhooks`; buat key baru
  (atau cabut-ulang) untuk klien yang memakainya. Key milik role USER tidak bisa memegang `product.create|update|delete`
  (USER memang tidak punya permission itu); JWT USER tidak berubah.
- **Rute kredensial dan akun kini hanya untuk sesi login (JWT), bukan API key** (F-P1-12, Medium): scope API key hanya
  ditegakkan `requirePermission`, sedangkan `POST/GET/DELETE /api-keys`, `POST /auth/mfa/setup|confirm|disable`,
  `GET/DELETE /auth/sessions`, `DELETE /auth/sessions/:id`, `GET /auth/login-history`, dan `POST /users/me/erasure` hanya
  dijaga `authMiddleware`. Key ber-scope sempit (mis. hanya `event.read`) lolos ke rute itu dengan hak penuh pemiliknya:
  `POST /api-keys` tanpa `scopes` mencetak key BARU dengan seluruh permission role pemilik (terbukti: 19 permission,
  termasuk `user.manage`, `tenant.manage`, `sso.manage`, `api-key.manage`), dan key baru itu tidak ikut tercabut saat key
  aslinya dicabut. `mfa/setup` dan `DELETE /auth/sessions` juga terbukti sampai ke efek. Middleware baru `requireJwtAuth`
  menolak API key apa pun scope-nya dengan 403 (penolakan per jenis autentikasi, bukan per scope). Dampak: klien yang
  memakai API key untuk mengelola key sendiri (mis. rotasi otomatis di CI) kini ditolak; gunakan sesi login. Belum
  tercakup: rute sumber daya (produk, event, webhook, upload) yang juga tidak menegakkan scope key (F-P1-13, butuh
  keputusan desain).
- **SSO: koneksi `openid-client` dikunci ke alamat yang divalidasi (anti DNS rebinding)** (F-P1-11, Low): guard `issuerUrl`
  (temuan S2) me-resolve DNS sendiri lalu `openid-client` me-resolve LAGI saat connect, jadi pemilik domain (TTL 0) bisa
  menjawab IP publik saat dicek dan `127.0.0.1`/`169.254.169.254` saat connect. `sso-http.ts` memasang
  `custom.setHttpOptionsDefaults({ lookup: pinnedLookup })` (lookup yang sama dengan webhook, F-P1-10) untuk discovery,
  JWKS, token endpoint, dan userinfo. Tanpa dependensi baru; dilewati kalau `SSO_ALLOW_PRIVATE_ISSUER=true`. Dengan ini
  semua request keluar yang URL-nya berasal dari input pengguna (webhook dan SSO issuer) terkunci ke alamat tervalidasi;
  panggilan `fetch` lain menuju host tetap (GitHub, Stripe, Resend, FCM, Twilio) atau konfigurasi operator
  (`MEILISEARCH_HOST`). Dampak: pengaturan default `openid-client` bersifat global di proses (hanya SSO yang memakainya).
  Belum diuji terhadap IdP sungguhan (TLS/SNI dan DNS asli).
- **Secret webhook tidak lagi disimpan sebagai plaintext di data job (Redis/dead-letter)** (F-P1-09, Low-Medium):
  `WebhookService.trigger` mendekripsi secret HMAC endpoint lalu memasukkannya ke data job BullMQ. Data itu
  diserialisasi ke Redis, bertahan di state `failed`, dan disalin utuh ke dead-letter queue oleh `webhook.worker.ts`
  (terlihat di Bull Board): siapa pun yang bisa membaca Redis atau dashboard dapat memalsukan tanda tangan webhook ke
  endpoint pelanggan. Kini job membawa CIPHERTEXT yang sama dengan di database (`encryptedSecret`, AES-256-GCM) dan
  worker mendekripsinya saat pengiriman (rotasi `ENCRYPTION_KEY_PREVIOUS` tetap berlaku). Job lama yang masih antre
  dengan `secret` plaintext tetap terkirim selama masa transisi (varian `@deprecated`, hapus satu rilis setelah
  deploy), dan handler dead-letter membuang field `secret` dari salinannya. Dampak: bentuk data job berubah (field
  `secret` -> `encryptedSecret`); job lama yang sudah ada di Redis/dead-letter tetap berisi secret plaintext sampai
  dikuras/dihapus. Tindakan operasional disarankan: kuras (drain) antrean `webhook-delivery` dan hapus job lama di
  `dead-letter`/`failed`; pelanggan yang secret-nya mungkin sudah terekspos dapat membuat endpoint baru.
- **Webhook: koneksi dikunci ke alamat yang divalidasi (anti DNS rebinding)** (F-P1-10, Medium): guard me-resolve hostname lalu
  memeriksa IP-nya, tetapi `fetch` me-resolve LAGI saat connect. Pemilik domain (TTL 0) bisa menjawab IP publik saat
  pengecekan dan `127.0.0.1`/`169.254.169.254` saat connect, sehingga guard lolos dan request tetap menuju alamat
  internal. Pengiriman webhook kini memakai `node:http(s)` dengan `lookup` kustom (`shared/security/pinned-http.ts`):
  alamat yang divalidasi adalah alamat yang disambung socket; hostname asli tetap dipakai untuk SNI/sertifikat TLS.
  Tanpa dependensi baru, tanpa keep-alive, redirect tetap tidak diikuti. Belum tercakup: SSO issuer (`sso.service.ts`)
  dan integrasi lain yang memakai `fetch` masih punya jeda pengecekan-ke-koneksi. Dampak: pengiriman webhook tidak lagi
  memakai `fetch` (test yang mengganti `global.fetch` harus memakai seam `pinnedPost`); URL dengan userinfo
  (`user:pass@host`) tidak lagi diteruskan sebagai kredensial.
- **Log pengiriman webhook tidak lagi memuat URL penuh** (F-P1-08, Low): saat penerima membalas non-2xx, worker mencatat
  `url: data.url`. URL webhook sering membawa kredensial di path/query/userinfo (mis. `https://hooks.example.com/T0/B1/<token>`,
  `?token=...`), sehingga token pelanggan masuk ke log aplikasi dan sistem log terpusat. Kini hanya `host` yang dicatat
  (konsisten dengan label breaker per-host). Dampak: log tidak lagi menunjukkan path endpoint; `webhookEndpointId` tetap
  ada untuk menelusuri endpoint-nya.
- **SSRF guard: rentang CGNAT dan IPv6 pembungkus IPv4 kini ditolak** (F-P1-07, Low-Medium): guard hanya memblokir
  rentang privat klasik, sehingga `100.64.0.0/10` (CGNAT, dipakai Tailscale dan jaringan internal sebagian cloud),
  `192.0.0.0/24` dan `198.18.0.0/15` lolos. Untuk IPv6, parser lama hanya membaca grup pertama sehingga alamat yang
  membungkus IPv4 (NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, Teredo, IPv4-compatible `::a.b.c.d`) dan `fec0::/10`,
  `ff00::/8` lolos. Kini alamat IPv6 diurai penuh; yang membungkus IPv4 ditolak atau dinilai dari IPv4-nya
  (IPv4-mapped). Blok dokumentasi (TEST-NET, `2001:db8::/32`) sengaja tidak diblokir. Dampak: webhook/SSO ke alamat
  di rentang tersebut kini ditolak; IPv6 NAT64/6to4 publik yang sah juga ditolak (konservatif).
- **Pengiriman webhook tidak lagi mengikuti redirect** (F-P1-06, Medium): `assertSafeOutboundUrl` hanya memeriksa URL
  awal, sedangkan `fetch` mengikuti `Location` secara default. Endpoint di host publik bisa membalas
  `302 -> http://169.254.169.254/...` (atau alamat internal lain) dan server mengirim POST bertanda tangan ke sana tanpa
  melewati guard (blind SSRF). Kini `redirect: 'manual'` dan balasan 3xx dianggap pengiriman gagal (di-retry BullMQ,
  log hanya memuat host). Dampak: endpoint yang sah-sah saja mengandalkan redirect (mis. http -> https) harus
  didaftarkan dengan URL akhirnya. Belum tercakup: DNS rebinding antara pengecekan guard dan koneksi.
- **`GET /auth/admin/audit/integrity` hanya untuk admin platform** (F-P1-05, Low-Medium): endpoint ini memverifikasi
  hash chain audit yang GLOBAL lintas tenant dengan memuat SELURUH baris audit ke memori lalu menghitung ulang hash satu
  per satu, tetapi cukup `audit.read` (ADMIN), sehingga admin tenant mana pun bisa memicunya berulang kali (beban
  memori/CPU server bersama) dan menerima id baris audit yang rusak milik tenant lain. Kini ditambah `requirePlatformAdmin`
  (ADMIN tanpa tenant). Job harian `verify-audit-chain-integrity` tidak terpengaruh. Dampak: admin tenant yang memanggil
  endpoint ini kini mendapat 403.
- **Isolasi tenant pada `GET/DELETE /upload/:id`** (F-P1-04, Medium): `file_uploads` tidak punya kolom tenant dan tidak
  ber-RLS, sehingga `upload.moderate` (ADMIN) berlaku global: admin sebuah tenant bisa membaca metadata (URL objek, nama
  asli) dan MENGHAPUS objek S3 beserta barisnya milik user tenant lain dengan UUID file-nya. Kini jalur moderasi
  (non-pemilik yang memegang `upload.moderate`) lewat `requireUploadInModeratorScope`: di mode tenant pemilik file harus ada
  di tenant itu (selain itu 404 yang sama dengan file tidak ada); tanpa header hanya ADMIN platform. Jalur pemilik dan
  penolakan non-pemilik tanpa izin moderasi tidak berubah. Dampak: admin tenant yang memoderasi file TANPA `X-Tenant-ID`
  kini mendapat 403.
- **Isolasi tenant pada route admin user** (F-P1-03, High): tabel `users` tidak punya RLS, dan `user.manage`/`audit.read`
  berlaku global. Admin sebuah tenant bisa melihat semua user lintas tenant (`GET /users` tanpa header `X-Tenant-ID`),
  menghapus (`DELETE /users/:id`), menghapus permanen datanya (`POST /users/admin/:id/erasure`), dan membaca riwayat login
  (`GET /auth/admin/users/:id/login-history`) user tenant lain cukup dengan UUID-nya. Kini keempat route memakai
  `requireTenantOrPlatformAdminForUsers` (tanpa header hanya ADMIN platform; admin bertenant tidak bisa naik ke mode
  platform dengan menghilangkan header) dan `requireTargetUserInTenantScope` (di mode tenant, target di tenant lain atau
  admin platform dijawab 404 yang sama dengan user tidak ada). ADMIN platform tetap bisa lintas tenant. Dampak: klien
  admin tenant yang memanggil route ini TANPA `X-Tenant-ID` kini mendapat 403.
- **Respons 500 tidak lagi membocorkan detail error di environment non-production** (F-P1-01): di luar production,
  `errorHandler` membalas `String(err)` mentah; untuk error Prisma itu memuat detail query dan baris (terobservasi di
  dev: hash bcrypt), dan staging/VPS yang ber-`NODE_ENV=development` ikut membocorkannya. Kini pesan 500 selalu
  `Internal server error` di semua environment; detail tetap ada di log, dicari lewat header respons
  `X-Correlation-ID`. Dampak: debugging lokal tidak lagi melihat pesan error langsung di respons.
- **`X-Correlation-ID` dari klien divalidasi** (F-P1-02): nilainya dulu dipakai ulang apa adanya ke setiap log, header
  respons, dan job queue. Kini hanya `[A-Za-z0-9._:-]` sepanjang 1–128 karakter yang dipakai ulang (UUID, ULID, ID
  gateway tetap lolos); selebihnya diganti UUID baru tanpa menolak request (mencegah pembengkakan log dan pemalsuan
  baris log).
- **Pendaftaran mandiri ke tenant kini harus diizinkan per tenant** (temuan self-join): `POST /auth/register` (dan akun
  BARU lewat Google/GitHub) dengan header `X-Tenant-ID` dulu langsung menjadikan pendaftar anggota tenant itu, tanpa
  persetujuan siapa pun (terbukti: register dengan `acme` → 201, user tercatat di tenant acme). Kolom baru
  `tenants.self_signup_enabled` (default `false`); tenant tertutup menjawab 403. Admin platform mengaturnya lewat
  `PATCH /api/v1/tenants/:id/self-signup` (`{"enabled": true|false}`, tercatat di audit log) atau `selfSignupEnabled`
  saat membuat tenant. Provisioning SSO dan login akun yang sudah ada tidak terpengaruh; register tanpa header tetap
  membuat akun tanpa tenant. **Perlu tindakan:** migration menutup SEMUA tenant yang sudah ada; buka lewat endpoint itu
  untuk tenant yang memang memakai pendaftaran terbuka. Rincian di `docs/tenant-self-signup.md`.
- **Login Google/GitHub hanya memakai email terverifikasi dan tidak lagi menautkan akun lokal yang belum terverifikasi**
  (temuan S3b): login Google tidak memeriksa `email_verified`, login GitHub memakai email profil publik tanpa status
  verifikasi, dan akun lokal yang belum terverifikasi (bisa didaftarkan penyerang dengan email korban) ikut ditautkan.
  Kini Google wajib `email_verified === true` (401), GitHub selalu memakai `GET /user/emails` dan hanya entri
  terverifikasi (401 kalau tidak ada atau endpoint gagal), dan akun lokal belum terverifikasi ditolak 403. **Perlu
  tindakan:** alur OAuth GitHub di frontend harus meminta scope `user:email`. Rincian di `docs/sso-security-audit.md` S3b.
- **Email dinormalisasi di seluruh aplikasi** (temuan S4): `users.email` unik secara peka huruf besar/kecil tanpa
  normalisasi, sehingga `Budi@acme.com` dan `budi@acme.com` bisa menjadi dua akun dan login dengan ejaan huruf lain tidak
  menemukan akun. Kini DTO auth dan `UserRepository` menyimpan/mencari bentuk kanonik (`trim` + huruf ASCII dikecilkan),
  dan migration `20261205000000_users_email_normalized` menyamakan data lama serta memasang CHECK
  `users_email_normalized`. **Perlu tindakan:** migration sengaja GAGAL kalau ada akun yang hanya berbeda huruf/spasi;
  selesaikan duplikatnya secara manual dulu (kueri dan langkahnya di `docs/sso-security-audit.md` S4).
- **Penautan otomatis SSO ke akun lokal yang sudah ada diperketat** (temuan S3): login SSO pertama menautkan akun lokal
  lewat email hanya dengan syarat "bukan milik tenant lain". Probe di sandbox (IdP tiruan, `openid-client` asli, Redis
  sungguhan) menautkan dan menerbitkan token pada empat kasus: IdP tanpa `email_verified`, `email_verified=false`, akun
  TANPA tenant (termasuk ADMIN platform, kalau emailnya ada di domain tenant), dan akun lokal yang belum terverifikasi
  (bisa didaftarkan orang lain lebih dulu). Kini keempatnya 403. **Perlu tindakan:** IdP yang tidak mengirim
  `email_verified` (mis. Entra ID tanpa klaim opsional) tidak lagi bisa menautkan ke akun lokal yang sudah ada; user baru
  tetap bisa. Pola yang sama di login Google/GitHub belum diubah. Rincian: `docs/sso-security-audit.md` S3.
- **Login CSRF SSO, jalur 1 ditutup** (temuan S1): sebelumnya `state` SSO hanya ada di Redis, jadi URL callback yang dimulai
  penyerang bisa dibuka di browser korban dan korban masuk sebagai akun penyerang (probe di sandbox dengan `openid-client`
  asli, Redis sungguhan, dan IdP tiruan: callback 302, `consume` 200 dengan token penyerang). Kini `/login` menyetel cookie
  pengikat `sso_bind_<hash state>` (`HttpOnly`, `SameSite=Lax`, path hanya rute SSO, 5 menit) yang hash-nya disimpan di
  `state`; callback tanpa cookie yang cocok ditolak 401 sebelum kode IdP ditukar (probe sesudah: 401; login sah dan dua
  tab bersamaan tetap jalan). **Perlu tindakan:** callback yang terbuka di browser/perangkat lain dari yang memulai login
  kini ditolak; login yang sedang berjalan saat deploy harus diulang. **Masih terbuka (jalur 2):** kode tukar
  `SSO_FRONTEND_CALLBACK_URL?code=…` yang dibuat penyerang di browsernya sendiri masih bisa ditukar oleh frontend korban.
  Rincian: `docs/sso-security-audit.md` S1.
- **SSRF lewat `issuerUrl` SSO dimitigasi** (temuan S2): `Issuer.discover(issuerUrl)` melakukan request dari server dan
  `openid-client` lalu mengikuti `token_endpoint`/`jwks_uri` dari dokumen metadata, tanpa guard SSRF (hanya webhook yang
  punya). Kini `issuerUrl` dibatasi 2048 karakter, diperiksa `assertSafeOutboundUrl` saat disimpan dan tepat sebelum
  discover di setiap login/callback, dan endpoint hasil discovery yang diakses server (token, jwks, userinfo) diperiksa
  sesudahnya. Pengecualian development: `SSO_ALLOW_PRIVATE_ISSUER=true` (IdP di localhost); di production `true` membuat
  aplikasi menolak start. **Perlu tindakan:** IdP yang `issuerUrl`-nya menunjuk ke host/IP privat atau lokal tidak lagi
  bisa dipakai di production. Batas: DNS rebinding di antara cek guard dan request klien HTTP belum tertutup penuh; setiap
  login menambah hingga 4 lookup DNS; diuji dengan guard tiruan, belum terhadap IdP sungguhan. Rincian:
  `docs/sso-security-audit.md` S2.
- **Route `/tenants` dan SSO admin hanya untuk admin platform** (#115): sebelumnya `tenant.manage` dan `sso.manage`
  dipegang SETIAP user ber-role `ADMIN`, termasuk yang terikat satu tenant. Terukur lewat probe baca-saja di Compose:
  `admin@example.com` (tenant `default`) bisa `GET /tenants` (200, semua tenant terbaca) dan lolos otorisasi untuk
  konfigurasi SSO tenant lain (`/auth/admin/sso/acme` = 404 "belum punya konfigurasi", bukan 403). Dari membaca kode
  (tidak dieksekusi): admin satu tenant bisa mengalihkan SSO tenant lain atau men-suspend-nya. Kini
  `requirePlatformAdmin` (`src/shared/middlewares/platform-admin.middleware.ts`), dipasang setelah `requirePermission`
  di 4 route `/tenants` dan `PUT`/`GET /auth/admin/sso/:tenantSlug`: hanya `ADMIN` dengan `tenantId` null, dibaca dari
  database (bukan klaim token); API key ditolak; header `X-Tenant-ID` tidak memengaruhi keputusan; selain itu 403.
  **Perlu tindakan:** `admin@example.com` tidak lagi bisa mengelola tenant/SSO. Seed menambah `platform@example.com`
  (ADMIN tanpa tenant, password seed yang sama), jadi seed harus dijalankan ulang terhadap database yang dipakai
  (untuk stack Compose: port 5432, bukan port di `.env` host kalau berbeda). Di server nyata, admin platform harus
  berupa user `ADMIN` dengan `tenant_id` NULL. Diverifikasi di Compose: `admin@example.com` 403 di kedua route,
  `platform@example.com` 200 di `/tenants` dan 404 (belum ada konfigurasi) di SSO.
- **`bcrypt` 6 menghilangkan rantai `node-pre-gyp` dan `tar`** (#116): 18-20 advisory `tar` baru (HIGH) menggagalkan
  `audit:check`. Satu-satunya jalur adalah `bcrypt 5 -> @mapbox/node-pre-gyp -> tar`, dan hanya dipakai saat install.
  Menaikkan override `tar` ke 8 tidak bisa (node-pre-gyp 1.0.11 memakai `tar.extract()` gaya lama, gagal "extract needs
  input or file", dan tar 8 butuh Node >= 22). `bcrypt` 6 memakai prebuild (glibc dan musl) tanpa keduanya; override
  `tar` dihapus dan `allowScripts` menjadi `bcrypt@6.0.0`. Hash buatan bcrypt 5 tetap terverifikasi. Diverifikasi:
  `npm ls tar` kosong, `audit:check` hanya menyisakan `zod` (diterima), `docker build` dan `require('bcrypt')` di image.
- **Paket OS image runner di-upgrade saat build** (#117): Trivy menandai `busybox`, `busybox-binsh`, `ssl_client`
  1.37.0-r31 (CVE-2026-140044, HIGH) karena tag `node:24-alpine` tertinggal dari repo Alpine (perbaikan r32). Stage
  `runner` kini menjalankan `apk upgrade --no-cache` sebelum `apk add`. Batas: hasil build bergantung pada isi repo Alpine
  saat build (base image sudah memakai tag bergerak).
- **`cross-spawn` 7.0.6 menjadi 7.1.2** (#114, lockfile saja): GHSA-ghv9-86vm-4v8m / CVE-2026-137199 (command injection
  khusus Windows), ada di dependency produksi lewat OpenTelemetry sehingga `audit:check` dan Trivy gagal.
- **Backup saat deploy tidak lagi terbaca user lain atau tertinggal setengah jadi** (#105): hasil
  `deploy/scripts/backup-db.sh` bermode 0644, dan dump yang gagal tertinggal sebagai `backup_*.sql.gz`. Kini file baru
  0600 (folder yang baru dibuat 0700), dan dump ditulis ke `*.partial` sampai sukses. Izin file/folder lama tidak diubah.
- **File backup dan file lokal tidak lagi ikut ke git atau Docker build context** (#101, #102): `.gitignore` hanya
  mengabaikan `backups/*.dump` dan `*.dump.meta`, bukan `*.sql.gz` dari `deploy/scripts/backup-db.sh`. `.dockerignore`
  tidak memuat `backups`, `.env.*`, maupun `local-uploads/`. Kini seluruh `/backups/` diabaikan git, dan ketiganya
  dikeluarkan dari build context. Batas: hanya `backups/` di root; `BACKUP_DIR` lain di dalam repo tidak tercakup.
- **Header `X-Tenant-ID` kini terikat ke identitas pemanggil** (temuan S1, #58): sebelumnya user atau API key milik
  satu tenant bisa memilih tenant lain lewat header (terukur: JWT dan API key dengan `X-Tenant-ID: acme` sama-sama
  mendapat 200). Kini `assertTenantBinding` di `authMiddleware`: tenant diambil dari user (JWT) atau dari API key
  (`key.tenantId`, fallback ke tenant pemilik); user tanpa tenant hanya boleh memilih tenant kalau `ADMIN`; selain itu
  403. Endpoint publik tanpa identitas (mis. `GET /products`) tidak terpengaruh.
- **Export di worker kini dibangun di dalam scope tenant job-nya** (temuan R22, #61): export `USERS` memuat user semua
  tenant (terukur: 5 baris termasuk user tenant lain, seharusnya 3), export statistik menghitung seluruh database, dan
  `AUDIT_LOG` bersifat global. Worker tidak punya konteks tenant; kini `tenantId` dari data job dipakai
  (`ExportRepository.runInTenantScope`) dan job tanpa tenant ditolak.
- **Statistik dashboard/analytics/reporting dibatasi ke tenant request** (temuan R21, #60); akses lintas tenant hanya
  lewat mode platform untuk `ADMIN` tanpa tenant, dan `AuditRepository.findRecent` dijaga `assertPlatformScope`.
- **Cache daftar event kini memuat `tenantId`** (temuan S2, #59): sebelumnya satu kunci cache dipakai semua tenant,
  sehingga tenant lain bisa menerima daftar event yang di-cache tenant pertama selama TTL 60 detik. Tanpa konteks
  tenant tidak ada cache. Daftar produk memakai pola yang sama (R15, #62).
- **RLS kini benar-benar berlaku di stack Docker Compose**: `POSTGRES_USER=app_user` menjadikan aplikasi **superuser
  bootstrap** yang mem-bypass Row-Level Security walaupun `FORCE ROW LEVEL SECURITY` (diukur: `select count(*) from
  products` = 3 untuk superuser vs 0 untuk role biasa pada data yang sama). Berlaku untuk `docker-compose.yml` dan
  `docker-compose.prod.yml`. Kini role aplikasi dibuat terpisah (`NOSUPERUSER NOBYPASSRLS`); 28 migration terbukti
  bisa diterapkan tanpa hak superuser. Role bootstrap tidak bisa diturunkan, jadi volume yang sudah ada butuh
  dump/restore — `docs/postgres-roles.md`.
- **Port database, Redis, dan aplikasi di `docker-compose.yml` (dev) tidak lagi terbuka ke semua interface**: `'5432:5432'`
  memublikasikan ke `0.0.0.0`; kini `127.0.0.1` (terukur: lewat IP LAN ditolak). Docker menambah aturan iptables sendiri
  yang biasanya melewati firewall host.
- **Grafana di `docker-compose.monitoring.yml` gagal start** (`make mountpoint ... read-only file system`): folder dashboard
  di-mount ke `/etc/grafana/provisioning/dashboards/json`, yaitu di dalam bind mount `:ro` yang `json/`-nya tidak ada di
  host. Kini di-mount ke `/etc/grafana/dashboards` dan `dashboards.yml` menunjuk ke sana. Ditemukan saat menjalankan stack
  monitoring di mesin pengembang; belum dicek apakah dashboard muncul setelah perbaikan.
- **Port stack monitoring (`docker-compose.monitoring.yml`) tidak lagi terbuka ke semua interface**: Prometheus (9090),
  Grafana (3001), Alertmanager (9093), Jaeger UI (16686) dan penerima OTLP/HTTP (4318) kini hanya di `127.0.0.1`
  (`docker compose config` menunjukkan `host_ip: 127.0.0.1` untuk kelimanya). Sebelumnya `'PORT:PORT'` memublikasikan UI
  tanpa autentikasi ke seluruh interface. Port host bisa diganti lewat `PROMETHEUS_HOST_PORT`, `GRAFANA_HOST_PORT`,
  `ALERTMANAGER_HOST_PORT`, `JAEGER_UI_HOST_PORT`, `OTLP_HTTP_HOST_PORT`. Aplikasi di host lain tidak bisa lagi mengirim
  ke `:4318` secara langsung. Port aplikasi di `docker-compose.prod.yml` (`3000:3000`) tidak diubah di sini.
- **Advisory dependency**: `@grpc/grpc-js` dan `brace-expansion` (HIGH) diperbaiki lewat update lockfile;
  `GHSA-vfj7-8cjw-p6xm` (`braces`, HIGH) **tidak punya versi perbaikan** (semua versi terdampak) dan hanya dependency
  development, jadi diterima di `scripts/npm-audit-allowlist.json` dengan justifikasi teknis dan tinjau ulang paling
  lambat 2027-04-01.
- **Advisory `zod` GHSA-mrhx-c7xc-m3w5 (HIGH, kehabisan memori pada koleksi besar) diterima di allowlist** dengan justifikasi
  teknis: perbaikan upstream hanya di zod 4.6.7 (lompatan mayor dari 3.25.76 yang dipakai), dan dampaknya dibatasi oleh
  batas body `express.json()` 100 KB (probe 27 Okt 2026: 50.000 elemen = ~14,5 MB heap, 69 ms). Tinjau ulang paling
  lambat 2027-02-01. Pengerasan tambahan (`.max()` pada array `scopes`) direncanakan terpisah.
- **Tiga entri allowlist dihapus karena sudah tidak berlaku.** `braces` GHSA-vfj7-8cjw-p6xm ditarik (withdrawn)
  di GitHub Advisory Database pada 23 Okt 2026. `@opentelemetry` GHSA-q7rr-3cgh-j5r3 dan GHSA-45rx-2jwx-cxfr sudah
  diperbaiki di versi terpasang (`sdk-node` dan `exporter-prometheus` 0.222.0 >= 0.217.0, `propagator-jaeger` 2.11.0
  >= 2.9.0). Yang tersisa di allowlist hanya `zod` GHSA-mrhx-c7xc-m3w5. Advisory picomatch GHSA-fc5q-39xc-vjpf
  (ditarik 18 Nov 2026) tidak pernah perlu diizinkan.
- **Alasan entri allowlist `zod` diperbarui:** `scopes` dan `eventTypes` sudah dibatasi `.max()` (#86), bukan lagi
  "direncanakan terpisah". Tanggal `reviewBy` tetap 2027-02-01.
- **Gauge `queue_worker_up` dan `queue_jobs_total` tidak lagi basi:** saat koneksi Redis aplikasi tidak siap
  atau pembacaan Redis gagal/timeout saat scrape, seri yang bersangkutan dihapus dari `/metrics` (sebelumnya
  tertinggal di nilai terakhir dan terbaca seolah-olah masih benar). Seri yang hilang berarti "tidak diketahui":
  alert berbasis `== 0`/`> 0` tidak menyala selama itu, dan kondisi Redis mati ditangani `RedisDown`.
- **Dokumentasi OpenAPI memuat batas ukuran array:** `scopes` (API key) dan `eventTypes` (webhook) kini
  menampilkan `maxItems` (dan `maxLength` per scope) di `/api-docs`, diambil dari sumber yang sama dengan validasi
  zod (`getPermissionsForRole('ADMIN')`, `WEBHOOK_EVENT_TYPE_LIST`, `MAX_SCOPE_LENGTH`). Tes baru
  `openapi.limits.spec.ts` mengunci angka di dokumentasi ke perilaku zod yang sebenarnya.
- **`aquasecurity/trivy-action` di-pin ke SHA commit penuh** (temuan T10), bukan `@master`: ref yang bisa
  berubah pada scanner keamanan adalah risiko rantai pasok (insiden 2026-03-19, tag action di-force-push ke
  malware). Lihat `docs/sbom-and-signing.md`.
- **Semua action di workflow di-pin ke SHA commit penuh** (temuan T12), termasuk `appleboy/ssh-action` yang
  memegang secret SSH VPS. Penjaga `workflow-pinning.spec.ts` gagal di PR kalau ada action tidak ber-pin, dan
  `.github/dependabot.yml` (ekosistem `github-actions`) menjaga pin tetap diperbarui lewat PR.
- **Port aplikasi di `docker-compose.prod.yml` kini diikat ke `127.0.0.1`** (sebelumnya `3000:3000`, yaitu semua
  interface): klien bisa menjangkau aplikasi langsung dan melewati nginx (TLS, HSTS, dan rate limit di
  tingkat proxy). Semua konsumen di repo (`deploy/nginx/`, `deploy.sh`, `deploy-blue-green.sh`) sudah memakai
  `127.0.0.1:3000`, jadi tidak ada yang putus. Postgres dan Redis memang tidak memublikasikan port. Konfigurasi
  baru tervalidasi lewat `docker compose config` (`host_ip: 127.0.0.1`); stack prod BELUM dijalankan, jadi bind
  runtime belum diuji.

### Diperbaiki
- **`url` registrasi webhook dibatasi 2048 karakter** (#113): sebelumnya tanpa batas (hanya dibatasi body 100 KB). Lebih
  dari itu = 422 ("URL maksimal 2048 karakter"); OpenAPI memuat `maxLength` yang sama dan nilainya dikunci tes.
- **Dokumen health check deploy menyebut `/ready`** (#109, dokumen/komentar saja): `deploy/README.md` dan diagram
  deployment kini sesuai `deploy.sh`. Batas yang dicatat: Redis/queue mati tetap 200 dan `SELECT 1` tidak mendeteksi
  migrasi yang merusak query tabel, sehingga rollback otomatis tidak terpicu untuk dua kasus itu (perilaku tidak diubah).
- **Backup saat deploy kini bisa berhasil di bawah Row-Level Security** (#106): `deploy/scripts/backup-db.sh` gagal
  dengan URL ber-`?schema=` dan dengan role aplikasi. Kini `schema=` dibuang, `BACKUP_DATABASE_URL` didukung, dan role
  tanpa bypass RLS ditolak sebelum file dibuat. **Perlu tindakan:** server butuh role superuser/`BYPASSRLS` untuk backup
  (`docs/backup-restore-guide.md`). Dump dan restore diuji pada PostgreSQL 16 di sandbox; `deploy.sh` tidak dijalankan.
- **Skrip backup/restore dan deploy** (#97-#100): `scripts/*.sh` dan `deploy/scripts/*.sh` kini executable (dengan mode
  644, `./deploy/scripts/deploy.sh` di clone bersih gagal `Permission denied`). `backup-db.sh` dan `restore-db.sh`
  menolak klien `pg_*` yang versi mayornya lebih baru dari server (darurat: `PG_ALLOW_NEWER_CLIENT=1`). Parameter URL
  `schema=` milik Prisma dibuang sebelum URL dipakai tool PostgreSQL di tiga skrip `scripts/`. Drill ulang dengan klien
  16.15 lolos (#103, `docs/disaster-recovery-drill-results.md`, termasuk daftar yang tidak tercakup).
- **Array `scopes` (API key) dan `eventTypes` (webhook) kini dibatasi ukurannya**: keduanya hanya punya batas bawah,
  sehingga body 100 KB berisi puluhan ribu elemen lolos sampai validasi Zod, yang mencatat satu isu per elemen gagal
  (terukur: 50.000 elemen = 50.001 isu, ~32 MB heap, 110 ms untuk satu request). Kini jumlah dibatasi ke jumlah nilai
  yang valid (`eventTypes`: daftar event; `scopes`: permission terbanyak satu role) dan panjang tiap `scope` ke 64
  karakter, dengan `.pipe()` agar pemeriksaan elemen dilewati begitu jumlah sudah melebihi batas (hasilnya satu isu,
  ~12 ms). Penolakan tetap 422 dengan pesan yang diterjemahkan lewat katalog i18n; input yang valid tidak berubah.
- **JSON rusak dan body terlalu besar kini dijawab 400/413, bukan 500**: error dari body parser Express
  (`express.json`) bukan `HttpError` kita sehingga jatuh ke cabang 500 generik di `errorHandler` — di luar production
  bahkan membocorkan `String(err)` mentah ke klien. Kini dipetakan lewat `type` body-parser: `entity.parse.failed` →
  400, `entity.too.large` → 413, `encoding.unsupported`/`charset.unsupported` → 415, `request.aborted`/
  `request.size.invalid` → 400, dengan pesan tetap yang diterjemahkan lewat katalog i18n. Error asing yang kebetulan
  ber-status 4xx tetap 500. Dampak operasional: klien yang salah kirim tidak lagi memicu alarm/laporan error 5xx.
- **Respons API kini baru dikirim setelah transaksi request ter-COMMIT** (temuan R24): `tenantMiddleware`
  mengirim respons begitu handler selesai, padahal transaksi baru di-COMMIT sesudahnya. Klien yang menerima `201`
  lalu langsung memakai hasilnya lewat koneksi database lain (mis. API key yang baru dibuat) bisa mendahului commit
  dan mendapat `401`/data kosong; di CI ini muncul sebagai kegagalan acak asersi E2E R23. Terbukti dengan eksperimen:
  `commit_delay` Postgres 50 ms membuat 20 dari 30 pemakaian pertama key mendapat 401 (semuanya valid setelah
  41-148 ms); tanpa perlambatan 0 dari 100. Kini byte respons ditahan sampai COMMIT selesai; kalau COMMIT gagal klien
  menerima error, bukan sukses palsu. Respons yang headernya sudah terkirim (streaming) tidak ditahan. Biaya: satu
  round-trip COMMIT (milidetik) pada setiap request bertenant. Job yang di-enqueue di tengah request tetap memakai
  `runInTenantTransaction` (R19).
- **API key tanpa header `X-Tenant-ID` kini berjalan di tenant milik key-nya** (R23): sebelumnya request ber-API key
  tanpa header tidak punya konteks tenant, sehingga tabel ber-RLS terlihat kosong (terukur: `GET /api-keys` dengan header
  `items=5`, tanpa header `items=0`) dan menulis data gagal dengan 500 (`POST /products`). `tenantMiddleware` kini
  memilih tenant dari `ApiKey.tenantId` ketika header tidak dikirim dan key valid; header yang dikirim tetap menang dan
  tetap diikat ke key oleh S1 (header tenant lain: 403). Key tidak dikenal, dicabut, kedaluwarsa, atau tanpa tenant tidak
  mendapat konteks tenant, dan tenant SUSPENDED ditolak 403. Biayanya satu lookup key dan satu query tenant tambahan per
  request ber-API key tanpa header.
- **Webhook tidak pernah terkirim** (R20, #63): `WebhookService.trigger()` tidak punya pemanggil di kode produksi
  (terukur: 0 job di antrean `webhook-delivery` setelah membuat/mengupgrade/menghapus produk dan membuat event; kini
  5 job dengan isolasi tenant utuh). Selain itu `trigger` melempar error kalau pencarian endpoint gagal (padahal
  dokumentasinya menjanjikan tidak pernah melempar), dan query-nya berjalan di transaksi request: query yang gagal
  membatalkan seluruh transaksi bisnis. Kini dispatch tidak ditunggu, tidak pernah melempar, dan mencari endpoint di
  transaksi tenant mandiri. Risiko yang diketahui: webhook bisa masuk antrean sebelum transaksi request ter-commit.
- **Repository tabel ber-`FORCE ROW LEVEL SECURITY` memakai koneksi tanpa `app.tenant_id`** (R15–R19, #49, #55–#57,
  #62): dengan role aplikasi non-superuser, penulisan ditolak (`42501`, HTTP 500) dan pembacaan kosong. Terukur pada
  `POST /webhooks` (500), `POST /exports` (500), dan `GET /products` (selalu kosong); mekanisme yang sama diperbaiki
  untuk events dan API key. Kini repository memakai `getScopedPrisma` (transaksi request yang membawa tenant); worker memakai transaksi mikro
  per langkah dari `tenantId` data job (`runInTenantTransaction`, `withTenantScope`). Stack Compose sebelumnya
  menyembunyikan ini karena aplikasi berjalan sebagai superuser (lihat bagian Keamanan di atas).
- **Image Docker tidak punya binding `bcrypt` dan tidak bisa menjalankan modul auth**: `npm ci --ignore-scripts` melewati
  install script bcrypt, dan tidak ada `npm rebuild`. Terbukti di `docker build` + `docker run` (`bcrypt_lib.node` tidak
  ada). Kini `npm rebuild bcrypt` di stage `deps` dan `prod-deps`; diverifikasi di Alpine.
- **Aplikasi tetap jalan saat Redis mati — kini terbukti dan diukur** (seri temuan runtime di laptop development):
  - `/ready` butuh ≈3,0 detik saat Redis mati, sama dengan `readinessProbe.timeoutSeconds: 3` Helm, sehingga probe
    bisa gagal karena dependency yang didokumentasikan opsional. Kini timeout dependency opsional 1000 ms (≈1,0 detik).
  - Shutdown menggantung 10 detik lalu keluar dengan kode 1 setelah satu request ke `/ready` atau `/metrics`
    (`QUIT` mengantre di belakang perintah yang tidak pernah selesai). Kini `quit()` dibatasi 2 detik lalu koneksi
    diputus paksa; `exit=0`.
  - `POST /auth/register` menggantung (timeout 8 detik tanpa respons) padahal user sudah tersimpan (percobaan ulang
    mendapat 409). Berlaku juga untuk reset password, kirim ulang verifikasi, notifikasi, webhook, dan export. Kini
    `tryEnqueue` memakai fallback sinkron yang sama dengan "Redis tidak dikonfigurasi".
  - Klien Redis cache membuat setiap request lewat rate limiter menunggu ≈0,59 detik (antrean offline menunggu
    siklus reconnect); kini ≈0,015 detik (`enableOfflineQueue: false`).
  - `/metrics` menggantung (metrik HTTP ikut hilang tepat saat alert dibutuhkan); kini 200 dalam ≈7 ms.
  Akar masalah yang sama: koneksi BullMQ memakai `maxRetriesPerRequest: null`, jadi perintah ke Redis yang mati
  tidak pernah gagal.
- **`prisma/seed.ts` gagal di database ber-RLS** (`42501` pada `products`, ditolak `FORCE ROW LEVEL SECURITY`) dan
  akun seed tidak bisa login (403 "Email belum diverifikasi"). Kini upsert produk/event berjalan dengan
  `app.bypass_rls` dan akun seed ditandai terverifikasi (juga pada `update`, agar database yang sudah ter-seed ikut
  terperbaiki).
- **Test PDF `export.spec.ts` gagal acak (≈4% per PDF)**: regex ekstraksi stream memakan byte deflate terakhir
  bernilai `0x0D` (terukur: 123 dari 3000 PDF vs 0). Ditambah test deterministik yang memaksa kasus itu.
- **Redis Cluster kini fail-fast** (temuan T21): command setelah seluruh node mati tidak pernah selesai (>15 detik),
  lebih buruk dari bug single-instance. Kini ditolak <1 ms dan pulih otomatis (≈258 ms) — `docs/chaos-engineering.md`.
- **Deploy blue-green kini memakai dua direktori terpisah** (temuan T20): blue dan green berbagi satu `cwd`, sehingga
  worker blue yang restart otomatis (`max_memory_restart`) menjalankan kode green yang belum lolos health check
  (dibuktikan dengan cluster PM2 sungguhan). Kini `BLUE_APP_DIR`/`GREEN_APP_DIR` wajib dan terpisah, fail-closed —
  `docs/blue-green-deployment.md`.
- **Skrip Disaster Recovery kini benar di bawah Row-Level Security** (temuan T19): `backup-db.sh` gagal dengan role aplikasi
  dan jalan pintas `--enable-row-security` menghasilkan backup KOSONG yang dinyatakan valid oleh `verify-backup.sh`;
  `verify-backup.sh` bisa menimpa production lewat URL beda ejaan (5 baris data hilang dalam uji); file backup berizin
  0644. Kini: role backup wajib `BYPASSRLS`/superuser (`BACKUP_DATABASE_URL`), pengecekan identitas database, verifikasi
  `row_security=off` dan mencakup tabel ber-RLS, izin 0600/0700, password tidak dicetak. Lihat `docs/backup-restore-guide.md`.
- **Kuota API key tidak lagi bisa tersangkut permanen tanpa TTL** (temuan T18): pola `INCR` lalu `EXPIRE` meninggalkan
  kunci tanpa TTL kalau `EXPIRE` gagal sekali (terukur di Redis 7: `ttl = -1`, lalu ditolak selamanya). Kini `MULTI/EXEC`
  atomik `SET NX EX` + `INCR`. Lihat `docs/api-gateway.md`.
- **Sinkronisasi secret dari Vault kini menulis `.env` dengan benar dan aman** (temuan T17): nilai berisi `"` atau `\`
  sebelumnya berubah diam-diam (terukur: 2 dari 10 nilai uji), `.env` dibuat berizin 0644, nama key berisi newline
  menyuntikkan baris `.env`, dan penulisan tidak atomik. Kini nilai di-encode aman (atau ditolak), izin 0600, key
  divalidasi, penulisan atomik. Lihat `docs/secrets-management.md`.
- **Kode tukar dan `state` SSO kini benar-benar sekali-pakai** (temuan T16): pola `get` lalu `del` membuat permintaan
  bersamaan sama-sama menerima token (terukur di Redis 7 sungguhan: 20 dari 20 panggilan bersamaan berhasil). Kini
  memakai `MULTI/GET/DEL/EXEC` atomik (tepat 1 dari 50). Hasil audit lengkap dan temuan yang masih terbuka
  (login CSRF, SSRF `issuerUrl`, `email_verified`) ada di `docs/sso-security-audit.md`.
- **Erasure data pribadi (item 2.3) kini benar-benar bekerja** (temuan T15). Dua cacat yang lolos dari unit test:
  (1) `PrivacyRepository.eraseUserData` menghapus 0 baris `api_keys` secara diam-diam karena `FORCE ROW LEVEL SECURITY`
  — kini memakai `withRlsBypass` dan gagal keras (rollback) kalau ada sisa baris; (2) job retensi 30 hari selalu gagal
  karena `eraseForUser` mencari akun soft-deleted lewat `findById` (memfilter `deletedAt: null`) — kini memakai
  `UserRepository.findByIdIncludingDeleted`. Lihat `docs/data-retention-policy.md`.
- **URL callback SSO dikunci sebagai kontrak eksternal** (temuan T7): test `app.sso-callback-contract.integration.spec.ts`
  memastikan path yang dikirim ke identity provider (`/api/v1/auth/sso/:tenantSlug/callback`) tidak berubah dan
  benar-benar dilayani. Mengubah/mematikannya akan membuat semua tenant SSO gagal login. Keputusan sunset v1
  (opsi A/B/C) dicatat di `docs/api-versioning.md` bagian 2.6.
- **Perubahan plan tenant kini tercatat di audit log** (temuan T2): siapa yang mengubah, kapan, dan dari plan
  apa ke plan apa. Kolom baru `audit_logs.details` (TEKS JSON, ikut hash chain hanya kalau terisi, sehingga
  hash baris lama tidak berubah). Migration `20260920000000_audit_log_details`. `TenantService.updatePlan`
  sekarang mengembalikan `{ tenant, previousPlan }`. Lihat `docs/audit-log-immutability.md`.
- **Router API versi baru terlindungi rate limit sejak dibuat** (temuan T8): `generalRateLimiter` dan
  `tenantRateLimiter` diekstrak dari `createV1Router()` ke `createApiRouter()`, titik awal wajib setiap
  router `/api/vN`. Perilaku v1 tidak berubah. Penjaga `api-router.guard.spec.ts` gagal kalau router versi
  dibuat dengan `Router()` polos. Lihat `docs/api-versioning.md` bagian 2.5.
- **CI tidak lagi mem-push dan menandatangani image pada run `pull_request`** (temuan T9): job
  `docker-build-and-scan` hanya login/push/sign/attest pada event `push` ke `main`; PR cukup build lokal,
  scan Trivy, dan SBOM. Lihat `docs/sbom-and-signing.md`.
- **Limiter per-IP tidak lagi membatasi trafik API key yang sah** (temuan T1): request
  yang sudah diautentikasi penuh lewat API key valid dan lolos kuota per-key dikecualikan
  dari batas 300 request/15 menit per IP, sehingga tier tinggi bisa tercapai dari satu IP.
  Trafik JWT/anonim, API key palsu, dan key yang melampaui kuota tetap terhitung. Batas
  sisa: sekitar 300 request konkuren per IP — lihat `docs/rate-limit-tiers.md`.
