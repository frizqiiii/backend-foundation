-- Temuan S4 — email disimpan dalam bentuk kanonik (tanpa spasi di tepi, huruf ASCII A-Z dikecilkan).
--
-- Sengaja `translate(... 'A..Z', 'a..z')`, BUKAN `lower()`: `lower()` bergantung locale database dan untuk huruf
-- non-ASCII bisa berbeda dari `toLowerCase()` JavaScript (terukur: `İ`). Versi ASCII-only identik dengan
-- `normalizeEmail` di aplikasi, di locale apa pun.
--
-- `users.email` unik secara peka huruf besar/kecil, sehingga `Budi@acme.com` dan `budi@acme.com` bisa menjadi
-- dua akun. Aplikasi kini menormalisasi email (`src/shared/utils/email.ts`); migration ini menyamakan data lama
-- dan memasang CHECK supaya jalur kode yang lupa menormalisasi gagal keras, bukan membuat duplikat diam-diam.
--
-- Tabel `users` tidak memakai RLS, jadi UPDATE di bawah mengenai semua baris walau dijalankan role aplikasi.
--
-- Kalau ada dua baris atau lebih yang hanya berbeda huruf besar/kecil atau spasi di tepi, migration SENGAJA
-- GAGAL di statement pertama, SEBELUM ada data yang diubah. Menggabungkan akun adalah keputusan manusia (relasi
-- refresh token, OAuth, SSO, produk, audit, dst.). Prisma mencatat migration ini sebagai gagal; setelah
-- duplikatnya diselesaikan: `npx prisma migrate resolve --rolled-back 20261205000000_users_email_normalized`
-- lalu `npx prisma migrate deploy`. Kueri pencarian duplikat: docs/sso-security-audit.md S4.
DO $$
DECLARE
  duplicate_groups integer;
BEGIN
  SELECT count(*) INTO duplicate_groups
  FROM (
    SELECT translate(btrim(email), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
    FROM users
    GROUP BY translate(btrim(email), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
    HAVING count(*) > 1
  ) AS d;

  IF duplicate_groups > 0 THEN
    RAISE EXCEPTION 'S4: % alamat email di tabel users hanya berbeda huruf besar/kecil atau spasi; selesaikan duplikat itu secara manual lalu jalankan ulang migration (lihat docs/sso-security-audit.md S4)', duplicate_groups;
  END IF;
END $$;

UPDATE users SET email = translate(btrim(email), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') WHERE email <> translate(btrim(email), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');

ALTER TABLE users ADD CONSTRAINT users_email_normalized CHECK (email = translate(btrim(email), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'));
