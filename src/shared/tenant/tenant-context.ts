import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { TenantPlanName } from '../security/rate-limit-tiers';

/**
 * Tenant Context — state tenant yang aktif untuk request yang sedang
 * berjalan, disimpan lewat `AsyncLocalStorage` (bukan `req.tenant`
 * biasa) SUPAYA layer Repository/Service yang tidak punya akses
 * langsung ke `req` (mis. dipanggil dari BullMQ worker/scheduler,
 * lihat `shared/queue`, `shared/scheduler`) tetap bisa membaca tenant
 * mana yang sedang aktif tanpa perlu mengoper parameter `tenantId` di
 * setiap pemanggilan fungsi secara manual.
 *
 * SENGAJA terpisah dari `shared/utils/request-context.ts` (yang murni
 * helper baca `req`, tidak stateful lintas-async) — dua kebutuhan
 * yang berbeda: itu untuk membaca data yang SUDAH ada di `req`, ini
 * untuk PROPAGASI state ke seluruh call-stack async turunan sebuah
 * request, termasuk callback/promise yang dijadwalkan di dalamnya.
 *
 * Fase 4 (RLS) — field `db` DITAMBAHKAN di sini. Sebelum RLS,
 * `tenantId`/`tenantSlug` saja cukup (Repository memfilter manual).
 * Sekarang, KALAU tenant context aktif, `db` berisi Prisma
 * TRANSACTION CLIENT yang sudah membawa `app.tenant_id` (lewat
 * `set_config(..., true)`, lihat `tenant.middleware.ts`) — Repository
 * yang menyentuh tabel ber-RLS WAJIB memakai client INI (lewat
 * `getScopedPrisma`), bukan client singleton biasa, atau RLS akan
 * fail-closed (menolak semua baris) walau tenant context "terlihat"
 * aktif di sisi aplikasi.
 */
export interface TenantContextValue {
  /** UUID internal `Tenant.id`. `null` = request TIDAK punya tenant
   * context aktif (mis. endpoint publik/infrastruktur seperti
   * `/health`, atau — selama masa transisi Phase 11 — endpoint bisnis
   * yang dipanggil tanpa header tenant sama sekali, lihat
   * `tenant.middleware.ts`). */
  tenantId: string | null;
  tenantSlug: string | null;
  /**
   * Fase 2 (item 2.11 — rate limit per-tier/plan) — paket layanan
   * tenant aktif, dipakai `tenantRateLimiter` (`app.ts`) untuk memilih
   * kuota per-tenant. SENGAJA OPSIONAL (`?`), BEDA dari `db` di bawah
   * yang wajib: menambahkan field WAJIB ke interface ini di Fase 4
   * (RLS) memecahkan seluruh pemanggil lama (4 file spec yang
   * membangun objek ini harus ikut diubah). Opsional = pemanggil lama
   * tetap valid dan `undefined` jatuh ke tier default (lihat
   * `getRateLimitTier`).
   */
  tenantPlan?: TenantPlanName | null;
  /**
   * Temuan self-join — `Tenant.selfSignupEnabled` tenant aktif. Opsional dengan alasan yang sama seperti
   * `tenantPlan`; `undefined` diperlakukan sebagai TERTUTUP (lihat `assertSelfSignupAllowed`).
   */
  tenantSelfSignupEnabled?: boolean;
  /**
   * Prisma transaction client yang sudah di-set `app.tenant_id` untuk
   * tenant ini (dibuka oleh `tenantMiddleware`, hidup selama SATU
   * siklus request). `null` kalau tidak ada tenant aktif — di kondisi
   * ini AMAN memakai Prisma client biasa (lihat `getScopedPrisma`),
   * karena RLS sudah fail-closed secara alami untuk tabel yang
   * dilindungi begitu `app.tenant_id` tidak pernah di-set di koneksi
   * manapun.
   */
  db: Prisma.TransactionClient | null;
}

const storage = new AsyncLocalStorage<TenantContextValue>();

/**
 * Menjalankan `fn` di dalam tenant context tertentu — SATU-SATUNYA
 * cara context ini terisi. Dipanggil oleh `tenantMiddleware` di awal
 * siklus hidup request; kode lain TIDAK PERNAH memanggil ini secara
 * manual di tengah request yang sudah berjalan.
 */
export function runWithTenantContext<T>(context: TenantContextValue, fn: () => T): T {
  return storage.run(context, fn);
}

/**
 * Membaca tenant context aktif. Mengembalikan context kosong
 * (`tenantId: null`, `db: null`) — BUKAN melempar error — kalau
 * dipanggil di luar `runWithTenantContext` (mis. dari test yang tidak
 * lewat middleware, atau dari worker yang belum diinstrumentasi
 * tenant context-nya). Pemanggil yang MEWAJIBKAN tenant aktif harus
 * mengecek `tenantId` sendiri dan melempar error yang sesuai
 * konteksnya (lihat `requireTenantId` di bawah) — helper ini sendiri
 * tidak berasumsi tenant selalu wajib, karena tidak semua bagian
 * aplikasi tenant-scoped (mis. `/auth/register` sebelum user attach ke
 * tenant mana pun).
 */
export function getTenantContext(): TenantContextValue {
  return storage.getStore() ?? { tenantId: null, tenantSlug: null, db: null };
}

/**
 * Sama seperti `getTenantContext().tenantId`, tapi melempar error
 * eksplisit kalau tidak ada tenant aktif — dipakai oleh Repository
 * yang query-nya WAJIB tenant-scoped (mis. yang menyimpan data baru
 * atas nama tenant tertentu) alih-alih diam-diam menyimpan
 * `tenantId: null`.
 */
export function requireTenantId(): string {
  const { tenantId } = getTenantContext();
  if (!tenantId) {
    throw new Error(
      'Tenant context tidak aktif — operasi ini wajib dijalankan di dalam runWithTenantContext (mis. request yang melewati tenantMiddleware dengan header X-Tenant-ID valid).'
    );
  }
  return tenantId;
}

/**
 * Fase 4 (RLS) — Prisma client yang HARUS dipakai Repository untuk
 * operasi apa pun yang menyentuh tabel yang sudah dilindungi RLS
 * (lihat migration `20260913120000_enable_rls_multi_tenancy`:
 * `products`, `events`, `api_keys`, `webhook_endpoints`,
 * `export_jobs`).
 *
 * - Tenant context aktif -> mengembalikan `db` (transaction client
 *   yang sudah membawa `app.tenant_id`, dibuka `tenantMiddleware`).
 * - Tidak ada tenant context -> mengembalikan `fallback` (client
 *   singleton biasa) APA ADANYA. Ini AMAN, BUKAN celah: tanpa
 *   `app.tenant_id` ter-set di koneksi manapun, policy RLS di kelima
 *   tabel itu fail-closed dengan sendirinya (lihat komentar migration)
 *   — jadi memakai client biasa di sini tidak membuka akses apa pun
 *   yang seharusnya tertutup.
 *
 * PENTING untuk Repository yang membungkus BEBERAPA operasi dalam
 * `$transaction([...])` (array form, mis. `ProductRepository.
 * applyUpgrade`): `Prisma.TransactionClient` (`db`) TIDAK punya method
 * `$transaction` — Postgres/Prisma tidak mendukung transaksi
 * bersarang. Kalau `getScopedPrisma(...)` mengembalikan `db` (berarti
 * kita SUDAH berada di dalam satu transaksi milik request ini),
 * operasi-operasi itu HARUS dijalankan berurutan langsung lewat `db`
 * (otomatis atomic terhadap transaksi request yang sama) — BUKAN
 * dibungkus `$transaction([...])` lagi. Lihat contoh penanganannya di
 * `ProductRepository.applyUpgrade`.
 */
export function getScopedPrisma(fallback: PrismaClient): PrismaClient | Prisma.TransactionClient {
  const { db } = getTenantContext();
  return db ?? fallback;
}

/**
 * Menjalankan `fn` dengan `app.bypass_rls = 'on'` aktif untuk KODE
 * DI DALAM `fn` SAJA (transaksi terpisah, tidak "membocorkan" bypass
 * ke request/transaksi lain). Dipakai TERBATAS untuk operasi internal
 * yang SENGAJA lintas-tenant (mis. job admin/migrasi data, backfill
 * baris `tenant_id NULL` lama) — SETIAP pemakaian helper ini adalah
 * titik yang perlu diaudit manual (lihat daftar pemakaian yang
 * diizinkan di docs/tenant-migration-strategy.md); jangan dipanggil
 * dari kode yang melayani request pengguna biasa.
 */
export async function withRlsBypass<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
    return fn(tx);
  });
}

/**
 * R19 — Menjalankan `fn` di transaksi tenant MANDIRI: transaksi baru milik `client` (koneksi sendiri), dengan
 * `app.tenant_id` ter-set, yang LANGSUNG ter-commit begitu `fn` selesai. Di dalam `fn`, `getScopedPrisma()` mengembalikan
 * transaction client ini.
 *
 * Kapan dipakai (alih-alih ikut transaksi request lewat `getScopedPrisma`): hanya untuk kebutuhan yang HARUS terlihat
 * oleh proses LAIN sebelum request selesai. Contoh nyata: baris `ExportJob` dibuat lalu job-nya di-enqueue ke BullMQ.
 * `tenantMiddleware` baru meng-commit transaksi request SETELAH handler selesai (byte respons pun baru dikirim sesudahnya), padahal worker (proses terpisah) bisa
 * mengambil job itu dalam hitungan milidetik. Tanpa commit mandiri, `markProcessing` di worker tidak menemukan barisnya.
 * Konsekuensinya baris ikut tersimpan walau request kemudian gagal; untuk job yang SUDAH di-enqueue itu memang benar.
 *
 * `tenantId` null -> `fn` dijalankan apa adanya di konteks yang sedang aktif (tanpa transaksi baru). Untuk tabel
 * ber-RLS hasilnya fail-closed (INSERT ditolak, baca kosong), bukan membuka akses lintas tenant.
 *
 * Trade-off: memakai SATU koneksi tambahan dari pool selama `fn` berjalan. Pakai hanya untuk operasi database singkat.
 */
export async function runInTenantTransaction<T>(
  client: PrismaClient,
  tenantId: string | null,
  fn: () => Promise<T>
): Promise<T> {
  if (tenantId == null) {
    return fn();
  }
  return client.$transaction(
    async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return runWithTenantContext({ tenantId, tenantSlug: null, db: tx }, fn);
    },
    { maxWait: 10_000, timeout: 30_000 }
  );
}

/**
 * R19 — Memastikan `fn` berjalan dengan `app.tenant_id` ter-set, di dua situasi berbeda:
 *  - Ada transaksi tenant AKTIF (alur request lewat `tenantMiddleware`): dipakai apa adanya, tanpa transaksi baru.
 *    Operasi ikut atomic dengan request dan jalur fallback sinkron tetap konsisten.
 *  - TIDAK ada (alur worker BullMQ/scheduler, yang tidak lewat middleware): membuka transaksi mikro mandiri untuk
 *    `tenantId` dari data job (`runInTenantTransaction`) yang ter-commit per panggilan.
 *
 * Transaksi mikro per langkah (BUKAN satu transaksi untuk seluruh job) disengaja: status seperti `FAILED` harus tetap
 * tersimpan walau job kemudian melempar ulang error untuk retry BullMQ. Satu transaksi besar akan ikut rollback.
 */
export async function withTenantScope<T>(
  client: PrismaClient,
  tenantId: string | null,
  fn: () => Promise<T>
): Promise<T> {
  if (getTenantContext().db) {
    return fn();
  }
  return runInTenantTransaction(client, tenantId, fn);
}
