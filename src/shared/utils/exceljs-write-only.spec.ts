import fs from 'node:fs';
import path from 'node:path';

/**
 * Pengunci alasan di `scripts/npm-audit-allowlist.json` untuk GHSA-2756-j7rr-9464 (unzipper, turunan exceljs):
 * advisory itu dianggap tidak terjangkau HANYA selama aplikasi menulis XLSX dan tidak pernah membaca/mengekstrak arsip.
 * Kalau ada kode di `src/` yang mulai membaca XLSX, tes ini gagal supaya allowlist ditinjau ulang, bukan dibiarkan usang.
 */
const SRC = path.resolve(__dirname, '../..');

function listTsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTsFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}

describe('exceljs hanya dipakai untuk MENULIS (alasan allowlist GHSA-2756-j7rr-9464)', () => {
  const usingExcelJs = listTsFiles(SRC).filter((f) =>
    /from ['"]exceljs/.test(fs.readFileSync(f, 'utf8'))
  );

  it('exceljs hanya diimpor oleh src/shared/utils/export.ts', () => {
    expect(usingExcelJs.map((f) => path.relative(SRC, f))).toEqual(['shared/utils/export.ts']);
  });

  it('kode itu tidak membaca atau men-stream XLSX', () => {
    const source = fs.readFileSync(usingExcelJs[0], 'utf8');

    expect(source).toContain('writeBuffer');
    expect(source).not.toMatch(/\.xlsx\.(load|readFile|read)\b/);
    expect(source).not.toMatch(/WorkbookReader|\.stream\b|unzipper|Extract/);
  });
});
