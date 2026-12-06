import { assertSelfSignupAllowed } from './self-signup';
import { runWithTenantContext } from './tenant-context';
import { ForbiddenError } from '../utils/http-error';

/** Temuan self-join — pendaftaran mandiri ke tenant hanya kalau tenant mengizinkan. */
describe('assertSelfSignupAllowed', () => {
  const withTenant = (selfSignup: boolean | undefined) =>
    runWithTenantContext(
      { tenantId: 'tenant-1', tenantSlug: 'acme', tenantSelfSignupEnabled: selfSignup, db: null },
      () => assertSelfSignupAllowed()
    );

  it('tanpa tenant context: boleh (akun tanpa tenant, perilaku lama)', () => {
    expect(() => assertSelfSignupAllowed()).not.toThrow();
    expect(() =>
      runWithTenantContext({ tenantId: null, tenantSlug: null, db: null }, () =>
        assertSelfSignupAllowed()
      )
    ).not.toThrow();
  });

  it('tenant yang mengizinkan: boleh', () => {
    expect(() => withTenant(true)).not.toThrow();
  });

  it.each([
    ['tertutup', false],
    ['field tidak ada (konteks lama)', undefined],
  ])('tenant %s: ForbiddenError', (_label, selfSignup) => {
    expect(() => withTenant(selfSignup)).toThrow(
      new ForbiddenError('Tenant ini tidak menerima pendaftaran mandiri.')
    );
  });
});
