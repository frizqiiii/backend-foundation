# Pendaftaran mandiri ke tenant (temuan self-join)

## Masalah
`tenantMiddleware` berlaku global, termasuk untuk request tanpa login. `UserRepository.create` mengisi `tenantId` dari
konteks request, jadi `POST /auth/register` dengan `X-Tenant-ID: acme` membuat user langsung di tenant acme dengan role
USER. Tidak ada persetujuan tenant. Terbukti di Compose dev (register → 201, user tercatat `acme`).

## Aturan sekarang
| Jalur | Tanpa tenant aktif | Tenant aktif, `selfSignupEnabled=false` (default) | Tenant aktif, `true` |
|---|---|---|---|
| `POST /auth/register` | akun tanpa tenant | 403 (sebelum lookup email) | akun di tenant itu |
| Akun BARU lewat Google/GitHub | akun tanpa tenant | 403 | akun di tenant itu |
| Login/penautan akun yang sudah ada | normal | normal | normal |
| Provisioning SSO tenant | tidak berlaku | tidak terpengaruh (jalur resmi) | tidak terpengaruh |

"Tenant aktif" = dari header `X-Tenant-ID` atau dari API key. Nilai `selfSignupEnabled` dibaca `tenantMiddleware` dari
cache slug (TTL 30 detik); endpoint pengubah menginvalidasi cache itu.

## Mengatur
- `PATCH /api/v1/tenants/:id/self-signup` body `{"enabled": true}` — butuh `tenant.manage` dan admin platform; tercatat
  di audit log (`field: selfSignupEnabled`, dari → ke).
- Atau `selfSignupEnabled: true` saat `POST /tenants`.

## Trade-off
- Migration menutup semua tenant yang ada; tenant yang mengandalkan pendaftaran terbuka perlu dibuka manual.
- Tenant tertutup tanpa SSO tidak punya jalur API untuk menambah anggota (belum ada endpoint undangan admin tenant).
- Pesan 403 hanya menyebut tenant tidak menerima pendaftaran; ia membenarkan bahwa slug tenant itu ada (slug sudah
  bisa dipastikan lewat endpoint publik lain).
