# OWASP ASVS Checklist (Level 1/2 — Self-Assessment)

Pemetaan kontrol yang sudah ada di proyek ini ke kategori [OWASP
Application Security Verification Standard (ASVS) 4.0](https://owasp.org/www-project-application-security-verification-standard/).
Ini **self-assessment internal**, BUKAN audit resmi/sertifikasi pihak
ketiga — dipakai sebagai peta "sudah ada di mana" untuk review
selanjutnya, bukan bukti kepatuhan formal.

Legenda: ✅ ada & aktif · ⚠️ sebagian/perlu perhatian · ❌ belum ada

## V1 — Architecture, Design and Threat Modeling

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 1.1 | Dokumentasi arsitektur | ✅ | `docs/architecture.md`, `docs/erd.md`, `docs/sequence-diagrams.md` |
| 1.2 | Autentikasi terpusat, satu implementasi | ✅ | Seluruh penerbitan token lewat `AuthService.issueTokensForUser` (termasuk OAuth & MFA — lihat komentar di method itu) |
| 1.4 | Kontrol akses terpusat | ✅ | `shared/security/permissions.ts` — Role → Permission, bukan `role === 'ADMIN'` tersebar |
| 1.9 | Isolasi multi-tenant | ⚠️ | Discriminator column (Phase 11) **plus** Row-Level Security PostgreSQL (`ENABLE` + `FORCE ROW LEVEL SECURITY`, policy `tenant_isolation`) pada 5 tabel: `products`, `events`, `api_keys`, `webhook_endpoints`, `export_jobs` (migrasi `20260913120000_enable_rls_multi_tenancy`). `users` dan `file_uploads` TIDAK punya RLS; isolasinya dijaga guard aplikasi (`user-scope.middleware`, `upload-scope.middleware`, F-P1-03/F-P1-04). Kebenaran RLS di database nyata hanya dibuktikan oleh `npm run test:rls` (butuh Postgres) |

## V2 — Authentication

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 2.1 | Password policy (panjang, kompleksitas) | ✅ | `auth.dto.ts` — min length, huruf besar/kecil, angka |
| 2.2 | Anti-brute-force / account lockout | ✅ | `shared/security/login-attempt-tracker.ts` |
| 2.3 | MFA tersedia | ✅ | Phase 12 — TOTP + recovery code, lihat `docs/security-guide.md` |
| 2.4 | Credential storage — hash, bukan plaintext/reversible | ✅ | bcrypt untuk password & recovery code |
| 2.5 | Recovery/reset password aman | ✅ | Token sekali-pakai berumur pendek, tidak membocorkan keberadaan email (`auth.service.ts`) |
| 2.7 | Generic error message (anti user enumeration) | ✅ | "Email atau password salah" untuk kedua kasus |
| 2.8 | MFA anti-replay | ✅ | TOTP window bawaan `otplib`; recovery code sekali-pakai (`usedAt`) |
| 2.10 | Service account / API key terpisah dari user credential | ✅ | Phase 12 — `ApiKey`, hash SHA-256, scope terbatas |

## V3 — Session Management

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 3.2 | Session ID/token dengan entropi tinggi | ✅ | JWT signed HS256; refresh token via `crypto.randomBytes` |
| 3.3 | Logout benar-benar mencabut sesi | ✅ | Token blacklist (access) + revoke (refresh) |
| 3.4 | Sesi timeout (idle & absolute) | ✅ | `JWT_EXPIRES_IN` (access), refresh token TTL 7 hari |
| 3.7 | Reuse detection untuk token yang sudah di-revoke | ✅ | Refresh token family revocation (Phase 9), lihat `security-guide.md` |

## V4 — Access Control

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 4.1 | Deny by default | ✅ | `authMiddleware` di seluruh rute terproteksi |
| 4.2 | Object-level authorization (bukan cuma function-level) | ✅ | Ownership check per-resource di Service layer (mis. `EventService`, `AuthService.revokeSession`) |
| 4.3 | Admin function terpisah & diaudit | ✅ | `AuditLog`, permission `*.manage`/`*.moderate` terpisah dari permission dasar |
| 4.4 | Scope API key ditegakkan, bukan hanya diperiksa saat dibuat | ✅ | `requirePermission` (rute ber-permission), `requireApiKeyScope` (produk/event/webhook/upload, F-P1-13), `requireJwtAuth` (rute kredensial dan akun hanya untuk sesi login, F-P1-12) |
| 4.5 | Fungsi admin lintas-tenant dibatasi ke platform admin / tenant yang sama | ✅ | `user-scope.middleware`, `upload-scope.middleware`, `requirePlatformAdmin` pada verifikasi integritas audit (F-P1-03/04/05) |

## V6 — Stored Cryptography

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 6.1 | Algoritma kriptografi standar, bukan buatan sendiri | ✅ | AES-256-GCM (Node `crypto` bawaan), bcrypt, HS256 |
| 6.2 | Key management — key TIDAK di-hardcode | ✅ | `ENCRYPTION_KEY`/`JWT_SECRET` dari environment variable, divalidasi panjangnya saat startup (`env.ts`) |
| 6.3 | Secret rotation didukung | ✅ | Phase 12 — `ENCRYPTION_KEY_PREVIOUS` (pola sama dgn `JWT_SECRET_PREVIOUS`) |
| 6.4 | Sensitive data at rest terenkripsi | ⚠️ | `User.mfaSecret` terenkripsi; **belum ada** column encryption untuk data sensitif lain (mis. jika suatu saat menyimpan PII tambahan) — evaluasi per-kasus di fase berikutnya |

## V7 — Error Handling and Logging

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 7.1 | Error message tidak membocorkan stack trace/detail ke client | ✅ | Global error handler; respons 500 generik di SEMUA environment (F-P1-01), `X-Correlation-ID` dari klien divalidasi (F-P1-02) |
| 7.2 | Security event logging (login gagal, dst) | ✅ | `AuditLog` — login/logout, gagal login, MFA gagal (`AuthService.verifyMfaLogin`) |
| 7.4 | Log TIDAK menyimpan credential/secret mentah | ✅ | Pino redaction untuk field sensitif (lihat `shared/config/logger.ts`) — `rawKey`/`mfaSecret` tidak pernah dilog |

## V8 — Data Protection

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 8.1 | Data sensitif tidak di-cache tanpa proteksi | ✅ | Tenant/feature-flag cache TIDAK menyimpan credential apa pun |
| 8.3 | Sensitive data dihapus/di-null-kan saat tidak diperlukan | ✅ | `MfaRepository.disableMfa` mengosongkan `mfaSecret` DAN menghapus recovery code dalam satu transaksi |

## V9 — Communications

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 9.1 | TLS di production | ✅ | Nginx + Let's Encrypt (`docs/security-guide.md`) |

## V10 — Malicious Code

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 10.3 | Dependency scanning | ✅ | `npm audit` (gate `npm run audit:check` dengan allowlist beralasan + `reviewBy`, `scripts/npm-audit-allowlist.json`), Trivy, GitHub Dependency Review (Phase 13, lihat `security-guide.md`) |

## V12 — Files and Resources

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 12.1 | Upload dibatasi ukuran, jumlah, dan tipe | ✅ | `upload.middleware.ts`: 5MB, `files: 1`, `fields: 5`, `fieldSize: 4KB` (F-P1-15); allowlist MIME + verifikasi magic bytes (`file-signature.ts`) |
| 12.2 | File upload tidak disimpan dengan nama/ekstensi buatan client | ✅ | Key = UUID + ekstensi dari tipe tervalidasi (F-P1-14); nama asli dibersihkan dan hanya metadata (F-P1-16); dibaca sebagai UTF-8 (F-P1-18) |
| 12.5 | File upload yang disajikan tidak bisa dieksekusi di origin aplikasi | ✅ | Provider lokal (dev): `nosniff`, CSP `sandbox`, non-gambar `attachment` (F-P1-17); S3: ContentType eksplisit |
| 12.6 | SSRF protection untuk URL dari user | ✅ | `ssrf-guard.ts` (rentang privat/CGNAT/IPv6 pembungkus IPv4), `pinned-http.ts` (koneksi dikunci ke alamat tervalidasi, anti DNS rebinding) dipakai webhook (F-P1-06/07/08/10) dan SSO issuer (F-P1-11); webhook tidak mengikuti redirect |

## V13 — API and Web Service

| # | Kontrol | Status | Catatan |
|---|---|---|---|
| 13.1 | Semua endpoint API tervalidasi input-nya | ✅ | Zod schema di setiap `*.dto.ts` |
| 13.2 | Rate limiting | ✅ | `authRateLimiter` + `generalRateLimiter`; **belum** ada limit granular khusus per percobaan kode MFA (lihat `security-guide.md` §"Belum ditegakkan") |
| 13.4 | API key TIDAK menggantikan otentikasi user sepenuhnya tanpa scope | ✅ | `ApiKeyService.resolveScopes` — scope ⊆ permission pemilik |

---

## Ringkasan gap yang diketahui (prioritas untuk fase berikutnya)

1. Row-Level Security untuk `users` dan `file_uploads` (V1.9): RLS sudah ada di 5 tabel lain; kedua tabel ini sengaja dijaga guard aplikasi karena `email` unik global dan jalur login/refresh tidak membawa tenant context.
2. Rate limit granular khusus percobaan kode MFA/recovery (V13.2).
3. Job re-encryption otomatis setelah rotasi `ENCRYPTION_KEY` (V6.3).
4. Auto-revoke API key saat pemiliknya di-soft-delete (V2.10).
5. Verifikasi rantai audit global bersifat O(N) (V7.2), kini hanya untuk platform admin (F-P1-05).

Detail teknis masing-masing gap ada di `docs/tenant-migration-strategy.md`
dan `docs/security-guide.md` §"Phase 12".
