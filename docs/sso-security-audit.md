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

### S1. Login CSRF: `state` tidak terikat ke browser yang memulai login [dibaca] — dinilai sedang

`state`, `nonce`, dan `code_verifier` disimpan hanya di Redis, tanpa pengikat ke browser pemulai (cookie). Penyerang dapat
memulai login SSO di browsernya, berhenti sebelum mengantar URL callback, lalu membuat korban membuka URL itu. Server
menemukan `state` di Redis, menukar kode dengan PKCE yang valid, dan menerbitkan kode tukar; frontend korban menukarnya dan
korban **masuk sebagai akun penyerang**. PKCE dan `state` di sini tidak menolong karena keduanya menjadi milik penyerang.
Belum direproduksi karena butuh IdP sungguhan.
**Mitigasi standar:** saat `/login`, set cookie `HttpOnly; SameSite=Lax; Path=/api/v1/auth/sso; Max-Age=300` berisi nilai acak,
simpan hash-nya di data `state` di Redis, lalu wajibkan cookie itu cocok di `/callback`. **Trade-off:** callback yang dibuka di
browser/perangkat lain (mis. pindah dari aplikasi mobile ke browser, webview tertanam) akan ditolak. Perlu keputusanmu.

### S2. SSRF lewat `issuerUrl` — DIMITIGASI, sisa: DNS rebinding [dites-tiruan] — dinilai rendah (hanya admin platform)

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

Batas yang diketahui: guard me-resolve DNS sendiri, lalu klien HTTP `openid-client` me-resolve lagi, jadi DNS rebinding di
antara keduanya tidak tertutup penuh. Menutupnya butuh koneksi yang dikunci ke IP hasil cek (mis.
`custom.setHttpOptionsDefaults({ lookup })`); belum dikerjakan. Setiap login kini menambah hingga 4 lookup DNS. Pengujian
memakai guard tiruan (perilaku guard sendiri diuji di `ssrf-guard.spec.ts`); belum diuji terhadap IdP sungguhan.

### S3. Klaim `email_verified` tidak diperiksa; auto-link berdasarkan email [dibaca] — dinilai rendah sampai sedang

Login pertama menautkan identitas SSO ke akun lokal yang emailnya sama. Domain dicek (`@allowedEmailDomain`), tetapi
`email_verified` tidak. IdP yang membiarkan pengguna mengklaim email sembarang di domainnya (pola "nOAuth" pada Azure AD
multi-tenant) bisa dipakai untuk mengambil alih akun lokal yang sudah ada. Tergantung jenis IdP yang dipakai tiap tenant.
Mewajibkan `email_verified === true` bisa mematahkan IdP yang tidak mengirim klaim itu (Azure AD).

### S4. Email peka huruf besar/kecil di seluruh aplikasi [dibaca] — dinilai rendah

Tidak ada normalisasi email (`toLowerCase`) di pendaftaran, repository, maupun SSO. `Budi@acme.com` dari IdP tidak menemukan
akun `budi@acme.com`, sehingga akun ganda bisa terbentuk. Bukan spesifik SSO.

### S5. Catatan desain [dibaca]

- Login SSO tidak meminta MFA lokal (IdP bertanggung jawab atas faktor keduanya): keputusan wajar, tetapi perlu diketahui.
- `error_description` dari IdP diteruskan apa adanya ke pesan error (JSON, bukan HTML): risiko rendah.
- `emailVerifiedAt` diisi otomatis untuk user hasil provisioning tanpa memeriksa `email_verified` (lihat S3).

## Yang TIDAK diaudit

Alur end-to-end dengan IdP sungguhan (tidak ada IdP di sandbox), validasi tanda tangan `id_token` (didelegasikan ke
`openid-client`), dan `sso.repository.ts` selain dari pembacaan singkat.
