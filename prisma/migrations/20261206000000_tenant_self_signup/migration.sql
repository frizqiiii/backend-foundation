-- Temuan self-join: pendaftaran mandiri ke tenant (register/akun baru Google/GitHub dengan header tenant)
-- kini harus diizinkan per tenant. Semua tenant yang sudah ada menjadi TERTUTUP (false); buka lewat
-- PATCH /api/v1/tenants/:id/self-signup kalau tenant memang memakai pendaftaran terbuka.
ALTER TABLE "tenants" ADD COLUMN "self_signup_enabled" BOOLEAN NOT NULL DEFAULT false;
