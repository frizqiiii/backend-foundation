import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * `deploy/scripts/backup-db.sh` (langkah [2/6] `deploy.sh`): file dump berisi data database, jadi tidak boleh
 * terbaca user lain, dan dump yang gagal tidak boleh tertinggal sebagai file yang tampak seperti backup.
 *
 * Skrip asli dijalankan sungguhan (bash + gzip); hanya `pg_dump` dan `psql` yang diganti stub di PATH.
 * Yang dijalankan adalah SALINAN di direktori sementara, supaya `.env.backup` di root repo tidak ikut terbaca.
 * Dilewati di Windows.
 */
const SOURCE_SCRIPT = path.resolve(__dirname, '../../../deploy/scripts/backup-db.sh');
const runOnBashHost = process.platform === 'win32' ? describe.skip : describe;

jest.setTimeout(30_000);

runOnBashHost('deploy/scripts/backup-db.sh — izin file dan dump gagal', () => {
  let root: string;
  let stubDir: string;
  let backupDir: string;
  let script: string;
  let envBackup: string;

  const stub = (name: string, body: string) => {
    fs.writeFileSync(path.join(stubDir, name), `#!/usr/bin/env bash\n${body}\n`, {
      mode: 0o755,
    });
  };
  const stubPgDump = (body: string) => stub('pg_dump', body);
  // Jawaban `SELECT rolsuper OR rolbypassrls`; argumen dicatat untuk diperiksa tes.
  const stubPsql = (body = 'echo t') => stub('psql', `echo "$*" >> "${root}/psql.args"\n${body}`);
  const recordPgDump = () => stubPgDump(`echo "$*" >> "${root}/pg_dump.args"\necho "-- isi dump"`);
  const args = (tool: string) => fs.readFileSync(path.join(root, `${tool}.args`), 'utf8');

  // `umask 022` di shell induk: tanpa umask di dalam skrip, hasilnya pasti 0644/0755.
  const run = (
    urls: Record<string, string> = { DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/db' }
  ): Promise<{ code: number; stderr: string }> =>
    new Promise((resolve) => {
      execFile(
        'bash',
        ['-c', 'umask 022; exec bash "$0"', script],
        {
          env: {
            PATH: `${stubDir}:${process.env.PATH ?? ''}`,
            ...urls,
            BACKUP_DIR: backupDir,
          },
          timeout: 20_000,
        },
        (error, _stdout, stderr) =>
          resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stderr })
      );
    });

  const mode = (file: string) => fs.statSync(file).mode & 0o777;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-backup-'));
    stubDir = path.join(root, 'stub');
    backupDir = path.join(root, 'backups');
    fs.mkdirSync(stubDir);
    stubPsql();
    script = path.join(root, 'project', 'deploy', 'scripts', 'backup-db.sh');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.copyFileSync(SOURCE_SCRIPT, script);
    envBackup = path.join(root, 'project', '.env.backup');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('dump berhasil: file 0600, direktori 0700, isi utuh, tanpa file .partial', async () => {
    stubPgDump('echo "-- isi dump"');

    expect((await run()).code).toBe(0);

    const files = fs.readdirSync(backupDir);
    expect(files).toEqual([expect.stringMatching(/^backup_\d{8}_\d{6}\.sql\.gz$/)]);
    const file = path.join(backupDir, files[0] as string);
    expect(mode(backupDir)).toBe(0o700);
    expect(mode(file)).toBe(0o600);
    expect(gunzipSync(fs.readFileSync(file)).toString()).toBe('-- isi dump\n');
  });

  it('pg_dump gagal di tengah jalan: exit non-zero dan tidak ada file tertinggal', async () => {
    stubPgDump('echo "-- dump parsial"\nexit 1');

    expect((await run()).code).not.toBe(0);
    expect(fs.readdirSync(backupDir)).toEqual([]);
  });

  it('skrip dihentikan (SIGTERM) saat dump berjalan: tidak ada file tertinggal', async () => {
    // $PPID stub = proses bash yang menjalankan skrip.
    stubPgDump('echo "-- dump parsial"\nkill -TERM "$PPID"\nsleep 1');

    expect((await run()).code).not.toBe(0);
    expect(fs.readdirSync(backupDir)).toEqual([]);
  });

  it('dump gagal tidak menghapus backup lama yang sudah ada', async () => {
    fs.mkdirSync(backupDir);
    const old = path.join(backupDir, 'backup_20200101_000000.sql.gz');
    fs.writeFileSync(old, 'lama');
    fs.utimesSync(old, new Date('2020-01-01'), new Date('2020-01-01'));
    stubPgDump('exit 1');

    expect((await run()).code).not.toBe(0);
    expect(fs.readdirSync(backupDir)).toEqual(['backup_20200101_000000.sql.gz']);
  });

  it('membuang parameter Prisma `schema=` sebelum URL dipakai psql dan pg_dump', async () => {
    recordPgDump();

    const res = await run({
      DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/db?schema=public&sslmode=require',
    });

    expect(res.code).toBe(0);
    for (const tool of ['psql', 'pg_dump']) {
      expect(args(tool)).toContain('postgresql://u:p@127.0.0.1:1/db?sslmode=require');
      expect(args(tool)).not.toContain('schema=');
    }
  });

  it('BACKUP_DATABASE_URL dipakai menggantikan DATABASE_URL', async () => {
    recordPgDump();

    const res = await run({
      DATABASE_URL: 'postgresql://app:p@127.0.0.1:1/db',
      BACKUP_DATABASE_URL: 'postgresql://backup:p@127.0.0.1:1/db?schema=public',
    });

    expect(res.code).toBe(0);
    for (const tool of ['psql', 'pg_dump']) {
      expect(args(tool)).toContain('postgresql://backup:p@127.0.0.1:1/db');
      expect(args(tool)).not.toContain('app:p@');
    }
  });

  it('cukup BACKUP_DATABASE_URL saja', async () => {
    recordPgDump();

    const res = await run({ BACKUP_DATABASE_URL: 'postgresql://backup:p@127.0.0.1:1/db' });

    expect(res.code).toBe(0);
  });

  it.each([
    ['role tunduk RLS', 'echo f', /tunduk pada Row-Level Security/],
    ['tidak bisa terhubung', 'exit 2', /tidak bisa terhubung/],
  ])('%s: berhenti sebelum pg_dump, tanpa file, password tidak dicetak', async (_n, psql, msg) => {
    stubPsql(psql);
    recordPgDump();

    const res = await run({ DATABASE_URL: 'postgresql://u:rahasia123@127.0.0.1:1/db' });

    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(msg);
    expect(res.stderr).not.toContain('rahasia123');
    expect(fs.existsSync(path.join(root, 'pg_dump.args'))).toBe(false);
    expect(fs.existsSync(backupDir)).toBe(false);
  });

  it('tanpa kedua URL: berhenti dengan pesan yang jelas', async () => {
    const res = await run({});

    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/DATABASE_URL tidak diset/);
  });

  describe('.env.backup', () => {
    const APP = 'postgresql://app:p@127.0.0.1:1/db';
    const FROM_FILE = 'postgresql://filerole:rahasia123@127.0.0.1:1/db';

    const writeEnvBackup = (content: string, fileMode = 0o600, file = envBackup) => {
      fs.writeFileSync(file, content);
      fs.chmodSync(file, fileMode);
    };

    const expectRefused = (res: { code: number; stderr: string }, message: RegExp) => {
      expect(res.code).toBe(1);
      expect(res.stderr).toMatch(message);
      expect(res.stderr).not.toContain('rahasia123');
      expect(fs.existsSync(path.join(root, 'pg_dump.args'))).toBe(false);
      expect(fs.existsSync(backupDir)).toBe(false);
    };

    beforeEach(() => recordPgDump());

    it('dipakai, dan mengalahkan DATABASE_URL aplikasi (tanda kutip, CRLF, schema= dibersihkan)', async () => {
      writeEnvBackup(
        `# komentar\r\nBACKUP_DATABASE_URL="${FROM_FILE}?schema=public&sslmode=require"\r\n`
      );

      expect((await run({ DATABASE_URL: APP })).code).toBe(0);
      expect(args('pg_dump')).toBe(`${FROM_FILE}?sslmode=require\n`);
    });

    it('BACKUP_DATABASE_URL dari environment tetap didahulukan, file tidak diperiksa', async () => {
      writeEnvBackup(`BACKUP_DATABASE_URL=${FROM_FILE}\n`, 0o644);

      const res = await run({ BACKUP_DATABASE_URL: 'postgresql://envrole:p@127.0.0.1:1/db' });

      expect(res.code).toBe(0);
      expect(args('pg_dump')).toBe('postgresql://envrole:p@127.0.0.1:1/db\n');
    });

    it('lokasi bisa diganti lewat BACKUP_ENV_FILE', async () => {
      const custom = path.join(root, 'rahasia.env');
      writeEnvBackup(`BACKUP_DATABASE_URL='${FROM_FILE}'\n`, 0o400, custom);

      expect((await run({ BACKUP_ENV_FILE: custom })).code).toBe(0);
      expect(args('pg_dump')).toBe(`${FROM_FILE}\n`);
    });

    it('isi file tidak pernah dieksekusi', async () => {
      const marker = path.join(root, 'tereksekusi');
      writeEnvBackup(`touch "${marker}"\nBACKUP_DATABASE_URL=${FROM_FILE}\n`);

      expect((await run()).code).toBe(0);
      expect(fs.existsSync(marker)).toBe(false);
    });

    it.each([
      ['640', 0o640],
      ['604', 0o604],
      ['620', 0o620],
      ['644', 0o644],
    ])('ditolak kalau izinnya %s', async (_label, fileMode) => {
      writeEnvBackup(`BACKUP_DATABASE_URL=${FROM_FILE}\n`, fileMode);

      expectRefused(await run({ DATABASE_URL: APP }), /chmod 600/);
    });

    it.each(['', '# kosong\n', 'BACKUP_DATABASE_URL=\n', 'DATABASE_URL=postgresql://x\n'])(
      'tanpa nilai BACKUP_DATABASE_URL (%j): berhenti, TIDAK jatuh ke DATABASE_URL',
      async (content) => {
        writeEnvBackup(content);

        expectRefused(await run({ DATABASE_URL: APP }), /tidak memuat BACKUP_DATABASE_URL/);
      }
    );

    it('BACKUP_ENV_FILE menunjuk file yang tidak ada: berhenti', async () => {
      const res = await run({ DATABASE_URL: APP, BACKUP_ENV_FILE: path.join(root, 'tidak-ada') });

      expectRefused(res, /BACKUP_ENV_FILE tidak ditemukan/);
    });
  });
});
