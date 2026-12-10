# Audit keamanan SSO (temuan T14, hasil T16)

Kode SSO (`sso.service.ts`, `sso.controller.ts`, `sso.repository.ts`) dibuat sesi AI paralel tanpa akses jaringan atau
Redis/IdP sungguhan, jadi belum pernah dijalankan. Dokumen ini mencatat hasil audit: apa yang sudah baik, apa yang
DIPERBAIKI, dan apa yang MASIH TERBUKA (perlu keputusan). Setiap klaim diberi jenis buktinya.

Jenis bukti: **[dijalankan]** dieksekusi dan hasilnya diamati; **[dibaca]** dari pembacaan kode, belum dijalankan;
**[dites-tiruan]** dites dengan tiruan yang meniru perilaku yang relevan.

## Yang sudah baik [dibaca]

- PKCE (`S256`), `state`, dan `nonce`; `nonce`, `state`, dan `code_verifier` divalidasi oleh `openid-client` di `callback`.
- `redirect_uri` dibentuk dari `APP_BASE_URL` (bukan dari request), sehingga tidak bisa dimanipulasi klien.
- `state` terikat ke tenant: `state` milik tenant A ditolak di callback tenant B.
- Identitas ditautkan lewat `(tenantId, sub)`, bukan email, untuk login berikutnya.
- Auto-link lintas-tenant ditolak (`Email ini sudah terdaftar di tenant lain`).
- `clientSecret` dienkripsi (`encryptionService`) dan tidak pernah dikembalikan API.
- Redis wajib (fail-closed), bukan fail-open: tanpa Redis SSO menolak, tidak berjalan tanpa proteksi state.
- Redirect ke frontend memakai `SSO_FRONTEND_CALLBACK_URL` tetap (env), bukan URL dari query; token tidak pernah ada di URL,
  hanya kode tukar sekali-pakai berumur 60 detik.
- Endpoint berada di bawah `authRateLimiter`.

## DIPERBAIKI: kode tukar dan `state` "sekali-pakai" ternyata tidak sekali-pakai (T16)

**Cacat [dijalankan].** `consume` dan `handleCallback` mengambil nilai dengan `redis.get(key)` lalu `redis.del(key)` sebagai dua
perintah terpisah. Permintaan yang bersamaan sama-sama lolos `GET` sebelum ada yang sempat `DEL`. Diukur dengan
`SsoService.consume` asli dan klien `ioredis` asli terhadap Redis 7.0 sungguhan: **2, 5, dan 20 panggilan bersamaan untuk
SATU kode tukar semuanya menerima token** (2/2, 5/5, 20/20).

**Dampak.** Kode tukar berada di URL redirect ke frontend (riwayat browser, log proxy, header Referer bila ada tautan keluar).
Penyerang yang melihat kodenya bisa berlomba dengan frontend yang sah dan sama-sama mendapat access+refresh token. Untuk
`state`, dampaknya diredam karena kode otorisasi IdP sendiri sekali-pakai, tetapi jaminannya tetap tidak berlaku.

**Perbaikan.** `takeOnce`: `MULTI` → `GET` → `DEL` → `EXEC`, atomik: hanya satu pemanggil yang menerima nilainya. Tidak butuh
`GETDEL` (Redis ≥ 6.2), dan berlaku juga untuk `Cluster` (satu kunci = satu slot).

**Bukti sesudah perbaikan [dijalankan].** Redis 7.0 sungguhan: 2, 5, 20, dan 50 panggilan bersamaan → **tepat 1** yang menerima
token dan sisanya ditolak; kunci terhapus. **[dites-tiruan]** `sso.service.spec.ts` memakai Redis tiruan yang menyisipkan
perintah seperti Redis sungguhan (model itu dicocokkan dengan hasil di atas); mengembalikan kode ke pola `get`+`del` membuat
9 tes gagal, termasuk tiga tes konkurensi.

## TERBUKA: butuh keputusan

### S1. Login CSRF: `state` tidak terikat ke browser — jalur 1 DIPERBAIKI (cookie pengikat), jalur 2 TERBUKA [dijalankan] — dinilai sedang

Ada DUA jalur. Keduanya [dijalankan] dengan probe di sandbox: `SsoController` + `SsoService` asli, `openid-client` asli
(discovery, token, verifikasi tanda tangan `id_token` RS256, `nonce`, PKCE), Redis 7 sungguhan, HTTP sungguhan dengan
cookie jar terpisah per "browser"; yang tiruan hanya IdP (server HTTP kecil di 127.0.0.1, `SSO_ALLOW_PRIVATE_ISSUER=true`)
dan repository. Belum diuji terhadap IdP sungguhan atau browser sungguhan.

**Jalur 1 (callback dibuka korban).** Penyerang memulai login di browsernya, login di IdP sebagai dirinya, berhenti sebelum
membuka URL callback `/api/v1/auth/sso/:tenantSlug/callback?code=…&state=…`, lalu membuat korban membukanya. Server menemukan
`state` di Redis, menukar kode dengan PKCE yang valid, dan menerbitkan kode tukar; frontend korban menukarnya dan korban
**masuk sebagai akun penyerang**. PKCE dan `state` tidak menolong karena keduanya milik penyerang.
- Sebelum perbaikan (`main` `26bfb47`): callback di browser korban 302, `consume` 200 dengan token akun penyerang.
- **Perbaikan (opsi A, `sso-browser-binding.ts`):** `/login` membuat nilai acak 64 byte, menyimpan hash SHA-256-nya di data
  `state` di Redis (`bindingHash`), dan mengirim nilai mentahnya sebagai cookie `sso_bind_<16 hex sha256(state)>`
  (`HttpOnly; SameSite=Lax; Path={path APP_BASE_URL}/api/v1/auth/sso; Max-Age=300`, `Secure` kalau `APP_BASE_URL` https).
  Callback mengambil dan menghapus `state` (sekali pakai, seperti sebelumnya), lalu menolak 401 *"Login SSO ini tidak
  dimulai dari browser ini"* kalau cookie tidak ada atau hash-nya tidak cocok (perbandingan `timingSafeEqual`), SEBELUM
  kode IdP ditukar. Cookie dihapus di setiap callback, termasuk yang ditolak.
- Sesudah perbaikan: jalur 1 = 401; login sah di browser yang sama = 302 lalu `consume` 200; dua login bersamaan di
  browser yang sama (dua tab, nama cookie per `state`) = keduanya 302; korban yang kebetulan punya cookie dari login lain
  tetap 401.
- Unit test: `sso-browser-binding.spec.ts`, `sso.service.spec.ts` (blok S1), `sso.controller.spec.ts` (termasuk header
  `Set-Cookie`/`Cookie` lewat Express asli dengan supertest). Delapan mutasi manual yang lolos `tsc` (cek dihapus, `state`
  lama diloloskan, cookie tidak diteruskan, nama cookie konstan, path `/`, `clearCookie` dihapus, `SameSite=Strict`,
  perbandingan dibalik) semuanya membuat tes gagal.

**Jalur 2 (kode tukar dikirim ke korban) — TERBUKA, diterima.** Penyerang menyelesaikan SELURUH alur di browsernya sendiri
(cookie pengikat cocok), menangkap redirect `SSO_FRONTEND_CALLBACK_URL?code=X`, lalu membuat korban membuka URL itu dalam
60 detik (halaman milik penyerang bisa membuat kode baru tepat saat korban membukanya). Frontend korban memanggil
`POST /auth/sso/consume` dan menerima token akun penyerang. Probe sebelum DAN sesudah perbaikan: `consume` 200 dengan token
penyerang. Cookie pengikat tidak menolong karena callback memang terjadi di browser penyerang. Menutupnya butuh pengikat
ke frontend, mis. PKCE antara frontend dan backend (`client_challenge` di `/login`, `client_verifier` wajib di `/consume`;
perubahan kontrak yang breaking) — belum dipilih (keputusan 4 Des 2026: opsi A saja).

**Trade-off yang diterima.**
- Callback yang dibuka di browser/perangkat lain dari yang memulai login ditolak (mis. login dimulai di webview aplikasi
  lalu callback terbuka di browser sistem). Pengguna harus memulai login ulang.
- Cookie pengikat adalah cookie pertama di aplikasi ini (sebelumnya murni Bearer token). Cookie ini bukan kredensial
  sesi: tanpa `state` yang cocok di Redis ia tidak berarti apa-apa, path-nya hanya rute SSO, dan umurnya 5 menit.
- `SameSite=Lax` (bukan `Strict`): callback adalah navigasi GET top-level dari domain IdP, dan `Strict` tidak mengirim cookie
  pada navigasi lintas-site itu. IdP yang memakai `response_mode=form_post` (POST lintas-site) tidak akan mengirim cookie
  `Lax`; aplikasi ini meminta `response_mode` bawaan (query), jadi tidak terdampak.
- `state` yang dibuat sebelum deploy perbaikan (tanpa `bindingHash`) ditolak: login yang sedang berjalan saat deploy (maks.
  5 menit) harus diulang.
- Nama cookie tanpa prefix `__Host-` (prefix itu mewajibkan `Path=/` dan `Secure`); subdomain lain di domain yang sama yang
  bisa menyetel cookie untuk domain induk tetap tidak bisa memalsukan nilai yang cocok dengan hash di Redis, tetapi bisa
  menimpa/menghapus cookie (gangguan login, bukan pengambilalihan).

### S2. SSRF lewat `issuerUrl` — DIMITIGASI; DNS rebinding ditutup di F-P1-11 [dites-tiruan] — dinilai rendah (hanya admin platform)

Masalah asli [dibaca]: `Issuer.discover(connection.issuerUrl)` melakukan permintaan dari server, dan `openid-client` lalu
mengikuti `token_endpoint`, `jwks_uri`, dst. dari dokumen metadata. `ssrf-guard.ts` hanya dipakai untuk webhook, sedangkan
`sso.dto.ts` hanya memakai `.url()`. Sejak #115 hanya admin platform (ADMIN tanpa tenant) yang bisa mengisi `issuerUrl`.

Mitigasi:
- `issuerUrl` dibatasi 2048 karakter (`SSO_ISSUER_URL_MAX_LENGTH`, 422 di atasnya).
- `assertSafeOutboundUrl` (guard yang sama dengan webhook) memeriksa `issuerUrl` (1) saat konfigurasi disimpan
  (`SsoConnectionService.upsert`) dan (2) tepat sebelum `Issuer.discover` di setiap login dan callback
  (`SsoService.buildOidcClient`), karena DNS bisa berubah sesudah konfigurasi tersimpan.
- Endpoint hasil discovery yang diakses SERVER (`token_endpoint`, `jwks_uri`, `userinfo_endpoint`) diperiksa dengan guard yang
  sama sesudah discover. `authorization_endpoint` dan `end_session_endpoint` tidak diperiksa: itu tujuan redirect browser,
  bukan request server.
- Pengecualian development: `SSO_ALLOW_PRIVATE_ISSUER=true` melewati semua pemeriksaan di atas supaya IdP di localhost bisa
  dipakai (mis. Keycloak lokal). Default `false`; di production `true` membuat aplikasi menolak start.

DNS rebinding (ditutup di F-P1-11): guard me-resolve DNS sendiri, lalu klien HTTP `openid-client` me-resolve lagi, sehingga
pemilik domain (TTL 0) bisa menjawab IP publik saat dicek dan `127.0.0.1`/`169.254.169.254` saat connect. Terbukti di
sandbox (domain dipetakan ke loopback lewat `/etc/hosts`, resolver guard di-mock menjawab IP publik): `Issuer.discover`
menyambung ke loopback. Kini `sso-http.ts` memasang `custom.setHttpOptionsDefaults({ lookup: pinnedLookup })` (lookup yang
sama dengan pengiriman webhook, `shared/security/pinned-http.ts`): alamat yang divalidasi adalah alamat yang disambung
socket, untuk discovery, JWKS, token endpoint, dan userinfo. Dilewati kalau `SSO_ALLOW_PRIVATE_ISSUER=true`. Pengecekan
guard di atas tetap dipakai (penolakan lebih awal dan literal IP, yang tidak melewati `lookup`). Setiap login masih
menambah hingga 4 lookup DNS. Dites dengan `openid-client` asli dan server HTTP lokal (`sso-http.spec.ts`); BELUM diuji
terhadap IdP sungguhan (TLS/SNI dan DNS sungguhan).

### S3. Penautan otomatis ke akun lokal yang sudah ada — DIPERBAIKI [dijalankan] — dinilai sedang

Login SSO PERTAMA (belum ada `SsoIdentity` untuk `(tenantId, sub)`) mencari user lokal lewat email dari IdP dan
menautkannya. Syarat lama hanya "bukan milik tenant LAIN" (`user.tenantId && user.tenantId !== tenantId`). Probe di
sandbox (`SsoService`/`SsoController` asli, `openid-client` asli, Redis 7 sungguhan, IdP tiruan yang menandatangani
`id_token` dengan klaim yang diatur, repository tiruan) di `main` `3dc1f35` — keempat kasus di bawah = 200 dan DITAUTKAN:

1. **`email_verified` tidak diperiksa** (pola "nOAuth"): IdP tanpa klaim itu, atau dengan `email_verified=false`, tetap
   menautkan ke akun lokal terverifikasi yang emailnya sama.
2. **Akun TANPA tenant ikut tertaut** (temuan baru): `tenantId = null` lolos syarat lama. Itu mencakup admin platform
   (ADMIN, tanpa tenant) dan user yang register tanpa `X-Tenant-ID`. Probe: akun ADMIN tanpa tenant yang emailnya ada di
   domain yang diizinkan tenant → token `ADMIN, tenant=null` diterbitkan lewat IdP milik tenant. Syarat nyata: email akun
   itu harus berada di `allowedEmailDomain` tenant tersebut (data seed `platform@example.com` tidak cocok dengan domain
   tenant seed).
3. **Pembajakan pra-akun** (temuan baru): penyerang lebih dulu register email korban dengan password (akun belum
   terverifikasi, belum bisa login). Login SSO korban menautkan akun itu; begitu email akun terverifikasi, password
   penyerang ikut berlaku.

**Perbaikan (`findOrProvisionUser`).** Penautan otomatis ke akun yang sudah ada hanya kalau SEMUA terpenuhi, selain itu
403 dengan pesan yang menyebut alasannya: akun milik tenant koneksi ini (`null` ditolak dengan pesan terpisah);
`email_verified === true` (boolean; klaim yang tidak ada, `false`, atau string `"true"` ditolak); `emailVerifiedAt` akun
lokal terisi. Tidak berubah: user BARU (JIT) tetap dibuat tanpa syarat `email_verified` (tidak ada akun yang diambil
alih), dan login berikutnya lewat `sub` yang sudah tertaut tidak memeriksa email lagi.

**Bukti sesudah [dijalankan].** Probe yang sama: kasus 1 (tanpa klaim dan `false`), 2, dan 3 = 403 tanpa tautan; akun
terverifikasi + `email_verified=true` = 200 dan tertaut; user baru tanpa klaim = 200; `sub` yang sudah tertaut = 200.
Unit test: `sso.service.spec.ts` blok S3. Mutasi manual yang lolos `tsc`: enam dari tujuh membuat tes gagal (cek tanpa
tenant, cek `email_verified`, cek `emailVerifiedAt`, `Boolean(email_verified)` alih-alih `=== true`, klaim dianggap selalu
terverifikasi, syarat ikut diterapkan ke user baru). Yang bertahan — mengembalikan syarat lama
`user.tenantId && user.tenantId !== tenantId` — ekuivalen: kasus `null` sudah ditolak oleh cek sebelumnya, dan Prisma
mengembalikan `null`, bukan `undefined`/string kosong.

**Trade-off yang diterima.** IdP yang tidak mengirim `email_verified` (mis. Microsoft Entra ID/Azure AD tanpa klaim
opsional) tidak bisa lagi menautkan otomatis ke akun lokal yang sudah ada; user baru tetap bisa. Pemilik akun lokal yang
belum terverifikasi harus reset password lalu verifikasi email dulu. Alternatif yang belum dipilih: flag per koneksi
(`requireEmailVerified`, butuh migration) atau penautan manual oleh admin.

**Di luar SSO:** pola penautan yang sama di login Google/GitHub ditangani di S3b.

### S3b. Penautan otomatis di login Google/GitHub — DIPERBAIKI [dites-tiruan] — dinilai sedang

`OAuthService.findOrCreateUser` menautkan provider ke akun lokal mana pun yang emailnya sama, dan membuat akun baru dengan
`emailVerifiedAt` langsung terisi. Tiga celah [dibaca]:

1. **Google tanpa `email_verified`.** Payload ID token tidak diperiksa `email_verified`. Akun Google boleh memakai alamat
   non-Gmail; tanpa klaim itu, kepemilikan alamat belum dibuktikan Google.
2. **GitHub memakai email profil publik tanpa status verifikasi.** Field `email` di `GET /user` tidak membawa flag
   `verified`; hanya `GET /user/emails` yang membawanya, dan endpoint itu dulu hanya dipanggil kalau email profil kosong.
   (GitHub sendiri hanya mengizinkan email terverifikasi sebagai email publik, tetapi itu kebijakan antarmuka GitHub,
   bukan jaminan API yang bisa diperiksa backend.)
3. **Akun lokal yang belum terverifikasi ikut ditautkan (pre-hijacking).** Penyerang mendaftar dengan email korban dan
   password miliknya; akun itu belum terverifikasi. Korban login dengan Google → akun penyerang ditautkan dan dipakai
   korban. Penyerang belum bisa login password selama email belum terverifikasi, tetapi email verifikasi pendaftaran
   terkirim ke kotak masuk korban — sekali korban mengekliknya, penyerang masuk dengan password-nya ke akun yang sedang
   dipakai korban.

Perbaikan:
- Google: `payload.email_verified === true` wajib (bukan sekadar truthy) → selain itu 401, tanpa lookup/buat/tautkan.
- GitHub: `GET /user/emails` selalu dipanggil; hanya entri `verified: true` yang dipakai. Email profil publik didahulukan
  kalau terverifikasi (perilaku lama), kalau tidak email utama yang terverifikasi. `/user/emails` gagal → 401.
- Akun lokal yang emailnya belum terverifikasi → 403 dan tidak ditautkan (sama dengan S3).
- Tenant akun TIDAK diperiksa, beda dengan S3: Google/GitHub bukan IdP yang dikendalikan tenant, jadi tidak bisa
  memalsukan email milik tenant lain.

Bukti [dites-tiruan]: unit test `oauth.service.spec.ts` (blok penautan Google dan email terverifikasi GitHub, 21 test
total). Delapan mutasi manual yang lolos `tsc` semuanya membuat tes gagal (tanpa cek Google, cek truthy, tanpa cek akun lokal, email
publik tak terverifikasi dipakai, tanpa filter `verified`, kegagalan `/user/emails` diabaikan, sembarang email
terverifikasi alih-alih yang utama, urutan publik/utama dibalik). Probe runtime tidak dijalankan: butuh ID token Google
dan kode GitHub sungguhan.

**Trade-off yang diterima.**
- Login GitHub kini **butuh scope `user:email`** di alur OAuth frontend; tanpa scope itu login GitHub ditolak, walau
  email profil publik ada.
- Akun Google/GitHub yang SUDAH tertaut sebelum perbaikan tidak diperiksa ulang (langkah 1 tidak berubah).
- Pemilik akun lokal yang belum terverifikasi hanya bisa lewat tautan verifikasi di email pendaftaran atau admin:
  tidak ada endpoint kirim ulang verifikasi, dan reset password tidak mengisi `emailVerifiedAt`.

### S4. Email peka huruf besar/kecil di seluruh aplikasi — DIPERBAIKI [dijalankan] — dinilai rendah

`users.email` unik secara peka huruf besar/kecil dan tidak ada normalisasi di DTO auth, repository, OAuth, maupun SSO:
`Budi@acme.com` dan `budi@acme.com` bisa menjadi dua akun, login/lupa-password dengan ejaan huruf lain tidak menemukan
akunnya, dan email dari Google/SSO dengan ejaan lain membuat akun baru. Bukan spesifik SSO.

**Perbaikan.**
- `normalizeEmail` (`src/shared/utils/email.ts`): `trim()` lalu HANYA huruf ASCII A-Z dikecilkan. Dipakai di
  `UserRepository.findByEmail`/`create` (menutup jalur OAuth/SSO yang tidak lewat DTO). DTO auth (register, login,
  forgot-password) memakai `z.string().trim().toLowerCase().email()` — hasilnya sama karena regex email Zod hanya menerima
  ASCII — sehingga kunci lockout login juga kanonik.
- Migration `20261205000000_users_email_normalized`: (1) gagal SEBELUM mengubah data kalau ada baris yang hanya berbeda
  huruf/spasi; (2) menyamakan data lama; (3) `CHECK users_email_normalized (email = translate(btrim(email), 'A..Z',
  'a..z'))`, supaya jalur kode yang lupa menormalisasi gagal keras, bukan membuat duplikat diam-diam. Prisma tidak
  memodelkan CHECK, jadi tidak menimbulkan drift.

**Kenapa ASCII-only, bukan `toLowerCase()`/`lower()` [dijalankan].** Di Postgres 16.15 (C.UTF-8), `İ` dikecilkan JS menjadi
`i̇` (i + titik gabung) dan oleh `lower()` menjadi `i`; hasil `lower()` juga bergantung locale database. Versi ASCII-only
dibandingkan untuk 63.458 karakter (seluruh BMP kecuali surrogate, plus tiga karakter astral) antara `normalizeEmail` dan
`translate(btrim(...))`: 0 beda, dan 0 hasil yang ditolak CHECK. Konsekuensi: huruf besar NON-ASCII dari IdP tetap peka
huruf (praktis tidak terjadi pada alamat email).

**Bukti [dijalankan].** Migration di Postgres 16.15 setelah semua migration sebelumnya: data huruf campur + spasi →
kanonik, sesudahnya insert huruf besar/spasi ditolak CHECK dan duplikat beda huruf ditolak unique; data bentrok →
`RAISE EXCEPTION` di statement pertama, data tidak berubah, constraint tidak terpasang; tabel kosong → constraint
terpasang. Unit test: `email.spec.ts`, `auth.dto.spec.ts` (blok S4), `user.repository.spec.ts` (blok S4). Tujuh mutasi
manual yang lolos `tsc` semuanya membuat tes gagal.

**Kalau migration gagal karena duplikat.** Cari dengan
`SELECT lower(btrim(email)), array_agg(id ORDER BY created_at) FROM users GROUP BY 1 HAVING count(*) > 1;`, putuskan akun
mana yang dipertahankan (relasi refresh token, OAuth, SSO, produk, dst.), ubah/hapus sisanya, lalu
`npx prisma migrate resolve --rolled-back 20261205000000_users_email_normalized` dan `npx prisma migrate deploy`.

### S5. Catatan desain [dibaca]

- Login SSO tidak meminta MFA lokal (IdP bertanggung jawab atas faktor keduanya): keputusan wajar, tetapi perlu diketahui.
- `error_description` dari IdP diteruskan apa adanya ke pesan error (JSON, bukan HTML): risiko rendah.
- `emailVerifiedAt` diisi otomatis untuk user BARU hasil provisioning tanpa memeriksa `email_verified` (tidak diubah
  di S3: tidak ada akun lama yang bisa diambil alih lewat jalur ini).

## Yang TIDAK diaudit

Alur end-to-end dengan IdP sungguhan (tidak ada IdP di sandbox), validasi tanda tangan `id_token` (didelegasikan ke
`openid-client`), dan `sso.repository.ts` selain dari pembacaan singkat.
