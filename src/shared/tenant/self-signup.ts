import { ForbiddenError } from '../utils/http-error';
import { getTenantContext } from './tenant-context';

/**
 * Temuan self-join — dipanggil SEBELUM membuat akun lewat pendaftaran mandiri (`POST /auth/register`, akun
 * baru lewat Google/GitHub). Tanpa tenant aktif: boleh (akun tanpa tenant, perilaku lama). Dengan tenant
 * aktif (header `X-Tenant-ID` atau API key): hanya kalau tenant itu mengizinkan (`selfSignupEnabled`).
 * Provisioning SSO TIDAK memakai ini: IdP tenant memang jalur keanggotaan resmi tenant.
 */
export function assertSelfSignupAllowed(): void {
  const { tenantId, tenantSelfSignupEnabled } = getTenantContext();
  if (tenantId !== null && tenantSelfSignupEnabled !== true) {
    throw new ForbiddenError('Tenant ini tidak menerima pendaftaran mandiri.');
  }
}
