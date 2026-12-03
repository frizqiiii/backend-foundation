# syntax=docker/dockerfile:1

# ============================================================================
# STAGE 0: base — image dasar bersama, dipakai ulang oleh stage lain
# ============================================================================
FROM node:24-alpine AS base
WORKDIR /app
# openssl & libc6-compat dibutuhkan oleh Prisma query engine di Alpine (musl).
RUN apk add --no-cache openssl libc6-compat

# ============================================================================
# STAGE 1: deps — install SELURUH dependency (termasuk devDependencies),
# dipakai untuk proses build & type-checking. TIDAK boleh --omit=dev di sini
# karena stage `builder` butuh typescript/ts-node dkk untuk compile.
# ============================================================================
FROM base AS deps
COPY package.json package-lock.json .npmrc ./
# python3/make/g++ dibutuhkan node-gyp untuk kompilasi native addon (bcrypt).
# --ignore-scripts: melewati SELURUH lifecycle script (termasuk `prepare`
# husky) — tidak relevan di image Docker, dan husky butuh git repo yang
# tidak ada di sini. HUSKY=0 saja TIDAK cukup: kalau husky-nya sendiri
# tidak terinstal (lihat stage prod-deps di bawah), script `prepare`
# akan mencoba menjalankan binary yang tidak ada sama sekali.
#
# `npm rebuild bcrypt` (HANYA bcrypt) setelah `npm ci --ignore-scripts`:
# dengan bcrypt 5 langkah ini WAJIB — binding native (`bcrypt_lib.node`) dibuat
# oleh install script-nya sendiri, yang ikut dilewati --ignore-scripts; tanpa
# langkah ini image TIDAK PUNYA binding dan `require('bcrypt')` gagal ("Cannot
# find module .../bcrypt_lib.node") — dibuktikan dengan `docker build` +
# `docker run`. Sejak bcrypt 6 (#116) binding datang sebagai prebuild di dalam
# paket (`prebuilds/linux-*/bcrypt.{glibc,musl}.node`, dimuat `node-gyp-build`),
# jadi langkah ini tidak lagi menentukan; dipertahankan sebagai jaring pengaman
# dan BELUM diuji dihapus di Alpine. python3/make/g++ (build-deps) ada persis untuk
# langkah ini kalau tidak ada binary prebuilt untuk musl/Alpine, jadi
# `apk del` HARUS sesudahnya. `npm rebuild <paket>` hanya menjalankan script
# paket itu (bukan `prepare` husky milik proyek).
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
  && npm ci --ignore-scripts \
  && npm rebuild bcrypt \
  && apk del .build-deps

# ============================================================================
# STAGE 2: builder — compile TypeScript → JavaScript & generate Prisma Client.
# ============================================================================
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# WAJIB dijalankan sebelum `npm run build`: tipe hasil `prisma generate`
# (mis. model `User`, `Product`) dipakai langsung oleh source TypeScript,
# jadi compile akan gagal jika Prisma Client belum digenerate lebih dulu.
RUN npx prisma generate
RUN npm run build

# ============================================================================
# STAGE 3: prod-deps — install HANYA production dependency (tanpa TypeScript,
# ts-node-dev, eslint, jest, dsb) untuk meminimalkan ukuran image akhir.
# ============================================================================
FROM base AS prod-deps
COPY package.json package-lock.json .npmrc ./
# --ignore-scripts: sama seperti stage `deps` — di sini bahkan lebih wajib,
# karena husky (devDependency) sengaja TIDAK terinstal via --omit=dev,
# jadi script `prepare` pasti gagal ("husky: not found") kalau tidak dilewati.
#
# `npm rebuild bcrypt`: lihat penjelasan di stage `deps`. Di sini PALING
# penting — stage inilah yang node_modules-nya disalin ke image `runner`
# (yang sengaja tidak punya npm/compiler lagi), jadi binding harus sudah
# jadi di stage ini sebelum build-deps dihapus.
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
  && npm ci --omit=dev --ignore-scripts \
  && npm rebuild bcrypt \
  && apk del .build-deps

# ============================================================================
# STAGE 4: runner — image final yang benar-benar dijalankan di production.
# Hanya membawa: node_modules production, hasil compile (dist), Prisma Client
# hasil generate, dan schema Prisma. Tidak ada source TypeScript maupun
# devDependencies sama sekali.
# ============================================================================
FROM node:24-alpine AS runner
WORKDIR /app
# `apk upgrade` SEBELUM `apk add`: tag `node:24-alpine` bisa tertinggal dari repo Alpine, sehingga
# image runner membawa paket OS (busybox, ssl_client) yang SUDAH punya versi perbaikan tapi belum
# ter-upgrade. Gate Trivy menggagalkan build pada HIGH (CVE-2026-140044, busybox r31 -> r32).
# Hanya stage `runner` yang dikirim ke production dan di-scan, jadi hanya di sini. Trade-off: hasil
# build bergantung pada isi repo Alpine saat build (base image sudah memakai tag bergerak).
RUN apk upgrade --no-cache \
  && apk add --no-cache openssl libc6-compat

# Image ini HANYA menjalankan `node dist/server.js`, tidak pernah
# memanggil npm/yarn/corepack — hapus bawaan base image node:24-alpine
# supaya tidak ikut masuk hasil scan Trivy sebagai attack surface (dan
# memang benar tidak dibutuhkan runtime). Ini menghilangkan sumber
# mayoritas temuan Trivy sebelumnya (termasuk 1 CRITICAL di `tar`),
# yang berasal dari npm CLI bawaan, BUKAN dari dependency aplikasi.
RUN rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/lib/node_modules/corepack \
    /opt/yarn-v1.22.22 \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn

ENV NODE_ENV=production

# Jalankan sebagai non-root user — praktik keamanan dasar container.
RUN addgroup -S nodejs && adduser -S nodejs -G nodejs

COPY --from=prod-deps /app/node_modules ./node_modules
# Prisma Client hasil generate (engine binary + kode) tersimpan di
# node_modules/.prisma — overlay dari builder stage, karena `prod-deps`
# tidak pernah menjalankan `prisma generate`.
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY package.json ./

USER nodejs

EXPOSE 3000

# HEALTHCHECK native Docker — dibaca langsung oleh `docker ps` (kolom
# STATUS), Docker Swarm, ECS, dan platform lain yang memahami
# instruksi Dockerfile ini tanpa perlu konfigurasi tambahan di luar
# image (beda dari healthcheck di docker-compose.yml yang HANYA
# berlaku saat dijalankan lewat Compose). Memakai `wget` bawaan
# BusyBox di Alpine — tidak perlu `apk add curl` yang akan menambah
# ukuran image.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

CMD ["node", "dist/server.js"]