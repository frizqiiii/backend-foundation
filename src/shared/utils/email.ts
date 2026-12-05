/**
 * Temuan S4 — bentuk kanonik alamat email di aplikasi ini: tanpa spasi di tepi, huruf kecil semua.
 *
 * `users.email` unik di Postgres secara peka huruf besar/kecil, jadi tanpa normalisasi `Budi@acme.com` dan
 * `budi@acme.com` menjadi dua akun, dan login/lupa-password dengan ejaan huruf lain tidak menemukan akunnya.
 * Dipakai di DTO auth (supaya kunci lockout juga seragam) DAN di `UserRepository` (supaya jalur OAuth/SSO
 * yang tidak lewat DTO ikut ternormalisasi). Database menegakkan bentuk yang sama lewat CHECK
 * `users_email_normalized` (migration `20261205000000_users_email_normalized`).
 *
 * HANYA huruf ASCII A-Z yang dikecilkan, sengaja: `String.prototype.toLowerCase()` dan `lower()` Postgres
 * tidak selalu sepakat untuk huruf non-ASCII dan hasil `lower()` bergantung locale database (terukur di
 * Postgres 16, C.UTF-8: `İ` → JS `i̇` (i + titik gabung), Postgres `i`). Versi ASCII-only identik dengan
 * `translate(..., 'A..Z', 'a..z')` di CHECK database, di locale apa pun. Email dari DTO sudah pasti ASCII
 * (regex `z.string().email()`); huruf besar non-ASCII dari IdP OAuth/SSO dibiarkan apa adanya.
 *
 * Catatan: RFC 5321 mengizinkan bagian lokal (sebelum `@`) peka huruf; dalam praktik penyedia email tidak
 * membedakannya, dan aplikasi ini memilih satu akun per alamat.
 */
export function normalizeEmail(email: string): string {
  return email.trim().replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}
