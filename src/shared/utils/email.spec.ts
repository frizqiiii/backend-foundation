import { normalizeEmail } from './email';

/** Temuan S4 — bentuk kanonik email; harus identik dengan CHECK `users_email_normalized` di database. */
describe('normalizeEmail', () => {
  it('mengecilkan huruf ASCII di bagian lokal dan domain', () => {
    expect(normalizeEmail('Budi.Santoso@Acme.COM')).toBe('budi.santoso@acme.com');
  });

  it('membuang spasi/tab/baris baru di tepi, bukan di tengah', () => {
    expect(normalizeEmail(' \tbudi@acme.com\n ')).toBe('budi@acme.com');
  });

  it('email yang sudah kanonik tidak berubah', () => {
    expect(normalizeEmail('budi+tag_1@acme.co.id')).toBe('budi+tag_1@acme.co.id');
  });

  it('huruf besar NON-ASCII dibiarkan (toLowerCase JS dan lower() Postgres tidak sepakat untuk huruf seperti İ)', () => {
    expect(normalizeEmail('İSTANBUL@X.COM')).toBe('İstanbul@x.com');
    expect(normalizeEmail('ÄNNE@ACME.COM')).toBe('Änne@acme.com');
  });

  it('idempoten', () => {
    const once = normalizeEmail('  MiXeD@Case.Org ');
    expect(normalizeEmail(once)).toBe(once);
  });
});
