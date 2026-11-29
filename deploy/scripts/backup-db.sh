#!/usr/bin/env bash
#
# Backup PostgreSQL — dump terkompresi + rotasi otomatis + opsional
# unggah ke S3 (memakai kredensial AWS yang sama dengan fitur upload
# aplikasi, prefix `db-backups/` terpisah dari file upload user).
#
# Jadwalkan lewat cron, mis. setiap hari jam 2 pagi:
#   0 2 * * * /path/ke/project/deploy/scripts/backup-db.sh >> /var/log/backend-foundation-backup.log 2>&1
#
# Variabel yang dibaca dari environment (isi lewat .env atau export
# manual sebelum memanggil script ini):
#   DATABASE_URL        — format standar Postgres connection URI; dipakai kalau
#                         BACKUP_DATABASE_URL kosong
#   BACKUP_DATABASE_URL — opsional; role untuk backup. Role yang dipakai WAJIB
#                         superuser atau BYPASSRLS (tabel memakai FORCE RLS)
#   BACKUP_DIR          — opsional, default ./backups
#   BACKUP_RETENTION_DAYS — opsional, default 7
#   BACKUP_S3_BUCKET    — opsional; kalau diisi, backup ikut diunggah ke S3
#   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_REGION — dibutuhkan
#     hanya kalau BACKUP_S3_BUCKET diisi

set -euo pipefail

# File dump berisi data database: tanpa umask ketat hasilnya 0644 dan folder baru 0755.
# `umask 077` -> file 0600, folder yang BARU dibuat 0700 (izin folder/file lama tidak diubah).
umask 077

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
FILENAME="backup_${TIMESTAMP}.sql.gz"
FILEPATH="${BACKUP_DIR}/${FILENAME}"

BACKUP_URL="${BACKUP_DATABASE_URL:-${DATABASE_URL:-}}"
if [ -z "$BACKUP_URL" ]; then
  echo "[ERROR] DATABASE_URL tidak diset (dan BACKUP_DATABASE_URL kosong). Backup dibatalkan." >&2
  exit 1
fi
# `schema=` hanya dikenal Prisma; libpq (psql/pg_dump) menolaknya. Parameter lain dipertahankan.
BACKUP_URL=$(printf '%s' "$BACKUP_URL" | sed -E 's/([?&])schema=[^&]*&/\1/; s/[?&]schema=[^&]*$//')

# Temuan T19 (sama dengan scripts/backup-db.sh): role yang tunduk RLS membuat pg_dump gagal. Diperiksa
# SEBELUM ada file/folder yang dibuat. JANGAN diakali dengan --enable-row-security: backup-nya bisa KOSONG.
if ! command -v psql >/dev/null 2>&1; then
  echo "[ERROR] psql tidak ditemukan (dibutuhkan untuk memeriksa role backup). Backup dibatalkan." >&2
  exit 1
fi
CAN_BYPASS_RLS=$(psql --dbname="$BACKUP_URL" -tAc "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user;" 2>/dev/null || echo "")
if [ "$CAN_BYPASS_RLS" != "t" ]; then
  if [ -z "$CAN_BYPASS_RLS" ]; then
    echo "[ERROR] tidak bisa terhubung ke database untuk memeriksa role backup. Backup dibatalkan." >&2
  else
    echo "[ERROR] role backup tunduk pada Row-Level Security (butuh superuser atau BYPASSRLS)." >&2
    echo "        Isi BACKUP_DATABASE_URL, lihat docs/backup-restore-guide.md. Backup dibatalkan." >&2
  fi
  exit 1
fi

mkdir -p "$BACKUP_DIR"

echo "[INFO] Memulai backup -> ${FILEPATH}"
# Ditulis ke *.partial dulu; nama akhir hanya dipakai kalau pg_dump DAN gzip sukses (pipefail).
# Trap EXIT menghapus sisa saat gagal atau dihentikan. Kalau proses di-SIGKILL, yang tertinggal
# bernama *.partial sehingga tidak tampak seperti backup yang sah.
PARTIAL="${FILEPATH}.partial"
trap 'rm -f "$PARTIAL"' EXIT
pg_dump "$BACKUP_URL" | gzip > "$PARTIAL"
mv "$PARTIAL" "$FILEPATH"
echo "[INFO] Backup lokal selesai ($(du -h "$FILEPATH" | cut -f1))"

# --- Rotasi: hapus backup lokal yang lebih tua dari RETENTION_DAYS ---
echo "[INFO] Menghapus backup lokal yang lebih tua dari ${RETENTION_DAYS} hari..."
find "$BACKUP_DIR" -name "backup_*.sql.gz" -type f -mtime "+${RETENTION_DAYS}" -print -delete

# --- Opsional: unggah ke S3 ---
if [ -n "${BACKUP_S3_BUCKET:-}" ]; then
  if command -v aws >/dev/null 2>&1; then
    echo "[INFO] Mengunggah ke s3://${BACKUP_S3_BUCKET}/db-backups/${FILENAME}"
    aws s3 cp "$FILEPATH" "s3://${BACKUP_S3_BUCKET}/db-backups/${FILENAME}"

    # Rotasi juga di sisi S3 — hapus object db-backups/ yang lebih tua
    # dari RETENTION_DAYS, supaya biaya storage tidak menumpuk tanpa batas.
    CUTOFF_DATE="$(date -d "-${RETENTION_DAYS} days" +%Y-%m-%d 2>/dev/null || date -v-"${RETENTION_DAYS}"d +%Y-%m-%d)"
    aws s3api list-objects-v2 --bucket "$BACKUP_S3_BUCKET" --prefix "db-backups/" \
      --query "Contents[?LastModified<='${CUTOFF_DATE}'].Key" --output text |
      tr '\t' '\n' | while read -r key; do
        if [ -n "$key" ]; then
          echo "[INFO] Menghapus backup S3 kedaluwarsa: $key"
          aws s3 rm "s3://${BACKUP_S3_BUCKET}/${key}"
        fi
      done
  else
    echo "[WARN] BACKUP_S3_BUCKET diset tapi AWS CLI tidak ditemukan — backup S3 dilewati." >&2
  fi
fi

echo "[INFO] Backup selesai: ${FILEPATH}"
