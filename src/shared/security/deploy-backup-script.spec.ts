import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * `deploy/scripts/backup-db.sh` (langkah [2/6] `deploy.sh`): file dump berisi data database, jadi tidak boleh
 * terbaca user lain, dan dump yang gagal tidak boleh tertinggal sebagai file yang tampak seperti backup.
 *
 * Skrip asli dijalankan sungguhan (bash + gzip); hanya `pg_dump` yang diganti stub di PATH. Dilewati di Windows.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/scripts/backup-db.sh');
const runOnBashHost = process.platform === 'win32' ? describe.skip : describe;

jest.setTimeout(30_000);

runOnBashHost('deploy/scripts/backup-db.sh — izin file dan dump gagal', () => {
  let root: string;
  let stubDir: string;
  let backupDir: string;

  const stubPgDump = (body: string) => {
    fs.writeFileSync(path.join(stubDir, 'pg_dump'), `#!/usr/bin/env bash\n${body}\n`, {
      mode: 0o755,
    });
  };

  // `umask 022` di shell induk: tanpa umask di dalam skrip, hasilnya pasti 0644/0755.
  const run = (): Promise<number> =>
    new Promise((resolve) => {
      execFile(
        'bash',
        ['-c', 'umask 022; exec bash "$0"', SCRIPT],
        {
          env: {
            PATH: `${stubDir}:${process.env.PATH ?? ''}`,
            DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/db',
            BACKUP_DIR: backupDir,
          },
          timeout: 20_000,
        },
        (error) => resolve(error ? (typeof error.code === 'number' ? error.code : 1) : 0)
      );
    });

  const mode = (file: string) => fs.statSync(file).mode & 0o777;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-backup-'));
    stubDir = path.join(root, 'stub');
    backupDir = path.join(root, 'backups');
    fs.mkdirSync(stubDir);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('dump berhasil: file 0600, direktori 0700, isi utuh, tanpa file .partial', async () => {
    stubPgDump('echo "-- isi dump"');

    expect(await run()).toBe(0);

    const files = fs.readdirSync(backupDir);
    expect(files).toEqual([expect.stringMatching(/^backup_\d{8}_\d{6}\.sql\.gz$/)]);
    const file = path.join(backupDir, files[0] as string);
    expect(mode(backupDir)).toBe(0o700);
    expect(mode(file)).toBe(0o600);
    expect(gunzipSync(fs.readFileSync(file)).toString()).toBe('-- isi dump\n');
  });

  it('pg_dump gagal di tengah jalan: exit non-zero dan tidak ada file tertinggal', async () => {
    stubPgDump('echo "-- dump parsial"\nexit 1');

    expect(await run()).not.toBe(0);
    expect(fs.readdirSync(backupDir)).toEqual([]);
  });

  it('skrip dihentikan (SIGTERM) saat dump berjalan: tidak ada file tertinggal', async () => {
    // $PPID stub = proses bash yang menjalankan skrip.
    stubPgDump('echo "-- dump parsial"\nkill -TERM "$PPID"\nsleep 1');

    expect(await run()).not.toBe(0);
    expect(fs.readdirSync(backupDir)).toEqual([]);
  });

  it('dump gagal tidak menghapus backup lama yang sudah ada', async () => {
    fs.mkdirSync(backupDir);
    const old = path.join(backupDir, 'backup_20200101_000000.sql.gz');
    fs.writeFileSync(old, 'lama');
    fs.utimesSync(old, new Date('2020-01-01'), new Date('2020-01-01'));
    stubPgDump('exit 1');

    expect(await run()).not.toBe(0);
    expect(fs.readdirSync(backupDir)).toEqual(['backup_20200101_000000.sql.gz']);
  });
});
