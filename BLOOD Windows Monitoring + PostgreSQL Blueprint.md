# BLODDB Windows Infrastructure Monitoring Dashboard

**Dokumen:** Technical specification, architecture, database schema, API contract, dan implementation plan  
**Target:** Windows 10/11 x64, web-based UI, Blood backend, PostgreSQL  
**Status:** Blueprint implementasi (bukan aplikasi yang sudah berjalan)

## 1. Tujuan
Membangun dashboard monitoring Windows yang menampilkan kondisi host saat ini, menyimpan histori metrik ke PostgreSQL, menyediakan grafik time-series, alert, dan dapat diperluas ke banyak server serta monitoring database.

### Ruang lingkup MVP
- CPU total (%), RAM used/total (%), disk used/free per volume, network RX/TX bytes per detik, uptime.
- Multi-host dengan agent Windows lokal; dashboard pusat untuk melihat host dan histori.
- Collector interval default 10 detik; agregasi grafik 1 menit; histori mentah 30 hari (semua configurable).
- Status host online jika sampel terakhir <= 30 detik, selain itu stale/offline.
- Penyimpanan PostgreSQL dengan parameterized SQL, transaksi dan connection pool.
- Filter host, waktu, auto-refresh, ringkasan health, grafik, dan daftar alert.

### Non-goals MVP
- Remote command execution, patch management, dan administrator credentials melalui browser.
- Monitoring Oracle/SQL Server/PostgreSQL yang mendalam (fase lanjutan).
- Public internet exposure tanpa autentikasi dan TLS yang diaudit.

## 2. Arsitektur

```text
Windows Host A ---- Collector (Blood + Windows metrics adapter) ---\
Windows Host B ---- Collector (Blood + Windows metrics adapter) ----> Blood HTTP API ---> PostgreSQL bloddb:5006
Windows Host N ---- Collector (Blood + Windows metrics adapter) ---/           |
                                                                     Web UI (HTML/CSS/JS)
                                                                     Browser localhost:8080
```

**Rekomendasi MVP:** Jalankan Blood collector + API pada satu mesin Windows terlebih dahulu. Gunakan Windows Performance Counters/PDH atau Windows API melalui FFI untuk metrik. Jangan menganggap metrik tersedia otomatis dari Blood. Gunakan `pkg/http` untuk HTTP, `sql.pg`/`pkg/pg` untuk PostgreSQL. Integrasi API/FFI Windows harus dibuat dan diuji terpisah.

**Catatan teknologi:** Blood masih pre-alpha, Windows experimental, dan implementasi kriptografi/TLS Blood belum diaudit. Gunakan hanya untuk pengembangan/lab; untuk deployment sensitif, tempatkan autentikasi/TLS pada reverse proxy tepercaya dan lakukan security review.

## 3. Database configuration

| Parameter | Nilai |
|---|---|
| Host | `127.0.0.1` (asumsi; ubah jika PostgreSQL remote) |
| Port | `5006` |
| Database | `bloddb` |
| User awal | `postgres` |
| Password | **Tidak disimpan dalam dokumentasi atau source**; gunakan secret yang sudah diberikan melalui environment variable |
| SSL | Sesuaikan konfigurasi server; untuk remote wajib TLS tepercaya |

> **Keamanan:** Kredensial `postgres` sebaiknya hanya untuk setup. Buat role aplikasi dengan hak minimum. Karena password sudah dibagikan di chat, pertimbangkan rotasi sebelum deployment.

Contoh environment (PowerShell, isi nilai password secara lokal tanpa menyimpannya di repo):

```powershell
$env:BLOOD_DB_HOST = '127.0.0.1'
$env:BLOOD_DB_PORT = '5006'
$env:BLOOD_DB_NAME = 'bloddb'
$env:BLOOD_DB_USER = 'blod_app'
$env:BLOOD_DB_PASSWORD = Read-Host 'DB password'
$env:BLOOD_HTTP_BIND = '127.0.0.1'
$env:BLOOD_HTTP_PORT = '8080'
```

Jangan log connection string yang mengandung password. Jika membentuk URL PostgreSQL, lakukan URL-encoding terhadap karakter khusus dalam password, atau gunakan parameter koneksi terpisah jika API driver mendukung.

## 4. SQL: database bootstrap

Jalankan di `psql` sebagai administrator PostgreSQL pada port 5006. Database dibuat **sekali**, terpisah dari migrasi schema.

```sql
-- Jalankan saat terhubung ke database postgres, bukan di dalam transaction block.
SELECT datname FROM pg_database WHERE datname = 'bloddb';
-- Hanya bila belum ada:
CREATE DATABASE bloddb;
```

Kemudian koneksi ke `bloddb` dan jalankan DDL berikut:

```sql
BEGIN;
CREATE SCHEMA IF NOT EXISTS monitor;

CREATE TABLE IF NOT EXISTS monitor.hosts (
  host_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hostname TEXT NOT NULL UNIQUE,
  display_name TEXT,
  os_name TEXT,
  agent_version TEXT,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS monitor.metric_samples (
  sample_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  host_id BIGINT NOT NULL REFERENCES monitor.hosts(host_id) ON DELETE CASCADE,
  sampled_at TIMESTAMPTZ NOT NULL,
  cpu_percent NUMERIC(5,2) CHECK (cpu_percent BETWEEN 0 AND 100),
  ram_total_bytes BIGINT CHECK (ram_total_bytes >= 0),
  ram_used_bytes BIGINT CHECK (ram_used_bytes >= 0),
  uptime_seconds BIGINT CHECK (uptime_seconds >= 0),
  CONSTRAINT ram_used_lte_total CHECK (ram_used_bytes IS NULL OR ram_total_bytes IS NULL OR ram_used_bytes <= ram_total_bytes),
  UNIQUE (host_id, sampled_at)
);
CREATE INDEX IF NOT EXISTS idx_samples_host_time ON monitor.metric_samples(host_id, sampled_at DESC);

CREATE TABLE IF NOT EXISTS monitor.disk_samples (
  sample_id BIGINT NOT NULL REFERENCES monitor.metric_samples(sample_id) ON DELETE CASCADE,
  volume_name TEXT NOT NULL,
  total_bytes BIGINT NOT NULL CHECK (total_bytes >= 0),
  free_bytes BIGINT NOT NULL CHECK (free_bytes >= 0 AND free_bytes <= total_bytes),
  PRIMARY KEY(sample_id, volume_name)
);

CREATE TABLE IF NOT EXISTS monitor.network_samples (
  sample_id BIGINT NOT NULL REFERENCES monitor.metric_samples(sample_id) ON DELETE CASCADE,
  interface_name TEXT NOT NULL,
  rx_bytes_per_sec NUMERIC(20,2) NOT NULL CHECK (rx_bytes_per_sec >= 0),
  tx_bytes_per_sec NUMERIC(20,2) NOT NULL CHECK (tx_bytes_per_sec >= 0),
  PRIMARY KEY(sample_id, interface_name)
);

CREATE TABLE IF NOT EXISTS monitor.alert_rules (
  rule_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_name TEXT NOT NULL UNIQUE,
  metric_name TEXT NOT NULL,
  threshold NUMERIC(12,2) NOT NULL,
  consecutive_samples INT NOT NULL DEFAULT 3 CHECK (consecutive_samples > 0),
  enabled BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS monitor.alert_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  host_id BIGINT NOT NULL REFERENCES monitor.hosts(host_id) ON DELETE CASCADE,
  rule_id BIGINT NOT NULL REFERENCES monitor.alert_rules(rule_id),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  peak_value NUMERIC(12,2),
  CHECK (closed_at IS NULL OR closed_at >= opened_at)
);
CREATE INDEX IF NOT EXISTS idx_alert_events_host_open ON monitor.alert_events(host_id, opened_at DESC);
COMMIT;
```

### Role aplikasi (opsional, direkomendasikan)

Buat role login dengan password melalui mekanisme interaktif `psql` (`\password blod_app`), bukan SQL literal yang tersimpan di history:

```sql
CREATE ROLE blod_app LOGIN;
GRANT CONNECT ON DATABASE bloddb TO blod_app;
GRANT USAGE ON SCHEMA monitor TO blod_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA monitor TO blod_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA monitor TO blod_app;
```

Untuk deployment serius, pisahkan role ingest (INSERT/UPDATE) dan role dashboard (SELECT), serta role migrasi schema. Jangan memberikan CREATE/ALTER/DROP ke runtime role.

## 5. Alur ingestion

1. Collector membaca counters Windows dan mengubah semua ukuran ke bytes, persen 0–100, waktu UTC.
2. Hitung rate network dari selisih counter kumulatif dibagi elapsed seconds; saat reset counter atau elapsed <= 0, tandai null/skip interval.
3. Validasi `hostname`, timestamp, ukuran payload dan rentang angka.
4. Gunakan transaksi: upsert host -> insert `metric_samples` dengan `RETURNING sample_id` -> insert disk/network child rows -> update `last_seen_at` -> COMMIT.
5. Retry kegagalan transient dengan exponential backoff dan jitter; gunakan `(host_id,sampled_at)` untuk deduplikasi.
6. Jika DB offline, buffer terbatas di lokal dengan batas ukuran/umur, lalu replay berdasarkan timestamp asli. Jangan menghapus data tanpa log drop count.
7. Hindari menulis sample parsial sebagai sukses; satu transaksi per sample.

### Contoh SQL parameterized untuk ingest

```sql
INSERT INTO monitor.hosts(hostname, os_name, agent_version, last_seen_at)
VALUES ($1, $2, $3, $4)
ON CONFLICT (hostname) DO UPDATE
SET os_name = EXCLUDED.os_name,
    agent_version = EXCLUDED.agent_version,
    last_seen_at = GREATEST(monitor.hosts.last_seen_at, EXCLUDED.last_seen_at)
RETURNING host_id;

INSERT INTO monitor.metric_samples(host_id, sampled_at, cpu_percent, ram_total_bytes, ram_used_bytes, uptime_seconds)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (host_id, sampled_at) DO UPDATE
SET cpu_percent = EXCLUDED.cpu_percent,
    ram_total_bytes = EXCLUDED.ram_total_bytes,
    ram_used_bytes = EXCLUDED.ram_used_bytes,
    uptime_seconds = EXCLUDED.uptime_seconds
RETURNING sample_id;
```

Untuk replay duplicate, `disk_samples` dan `network_samples` gunakan `INSERT ... ON CONFLICT (sample_id, volume_name/interface_name) DO UPDATE` agar child rows sinkron.

## 6. REST API contract (rancangan)

Base URL `http://127.0.0.1:8080/api/v1`. Gunakan JSON dan UTC ISO-8601.

| Method | Endpoint | Kegunaan |
|---|---|---|
| GET | `/health/live` | Process hidup (tanpa cek DB) |
| GET | `/health/ready` | DB terhubung dan dependency siap |
| GET | `/hosts` | Daftar host dan last seen |
| GET | `/hosts/{id}/latest` | Metrik terakhir |
| GET | `/hosts/{id}/metrics?from=...&to=...&bucket=1m` | Histori time-series |
| GET | `/hosts/{id}/disks` | Disk terbaru |
| GET | `/hosts/{id}/network` | Network terbaru |
| GET | `/alerts?state=open` | Alert aktif |
| POST | `/ingest/samples` | Ingest agent (authenticated) |

**Contoh payload POST** (contoh ilustratif, bukan data aktual):

```json
{
  "hostname": "WIN-DEV-01",
  "sampled_at": "2027-01-01T12:00:00Z",
  "cpu_percent": 18.2,
  "ram_total_bytes": 17179869184,
  "ram_used_bytes": 8589934592,
  "uptime_seconds": 72000,
  "disks": [{"volume_name":"C:\\","total_bytes":500000000000,"free_bytes":200000000000}],
  "network": [{"interface_name":"Ethernet","rx_bytes_per_sec":12000,"tx_bytes_per_sec":4000}]
}
```

API wajib validasi schema, ukuran request, timestamp terlalu jauh dari waktu server, rate limits, dan identitas agent. Jangan gunakan unauthenticated ingest di jaringan.

### Query histori untuk grafik

```sql
SELECT date_bin(INTERVAL '1 minute', sampled_at, TIMESTAMPTZ '2000-01-01 00:00:00+00') AS bucket,
       ROUND(AVG(cpu_percent), 2) AS cpu_avg,
       ROUND(AVG(100.0 * ram_used_bytes / NULLIF(ram_total_bytes,0)), 2) AS ram_avg_pct
FROM monitor.metric_samples
WHERE host_id = $1 AND sampled_at >= $2 AND sampled_at < $3
GROUP BY bucket ORDER BY bucket;
```

## 7. UI / UX

**Tema:** futuristic dark, blue-black, neon cyan; jangan mengandalkan warna saja untuk status.

- Header: nama aplikasi, host selector, time range (15m/1h/6h/24h/7d), refresh.
- KPI cards: CPU %, RAM %, disk %, network throughput, uptime, status.
- Grafik: CPU dan RAM time-series, network RX/TX, disk per volume.
- Panel: daftar host, alert aktif, recent events, last sample timestamp.
- Loading / empty / stale / DB disconnected state harus eksplisit.
- Mobile responsive, keyboard navigation, label dan contrast memadai.
- Frontend melakukan polling 5–10 detik pada MVP; jangan mengklaim streaming realtime sebelum diimplementasikan.

## 8. Struktur proyek yang disarankan

```text
blod-dashboard/
  README.md
  .gitignore
  .env.example
  package.blood
  src/
    main.blood
    config.blood
    api/
      routes.blood
      response.blood
    db/
      pool.blood
      repository.blood
    collector/
      windows_metrics.blood
      scheduler.blood
    domain/
      metrics.blood
      alerts.blood
  web/
    index.html
    styles.css
    app.js
  sql/
    001_init.sql
    002_seed_alerts.sql
  tests/
    ingest_tests.blood
    api_tests.blood
  ops/
    windows-service.md
    backup-restore.md
```

**Penting:** Struktur ini rancangan. API Blood berubah cepat; cek `blood guide`, `blood map`, dan dokumentasi versi compiler terpasang sebelum menulis implementasi `.blood`.

## 9. Tahapan implementasi

### Phase 0: Environment
- Install PostgreSQL dan pastikan listener `5006` aktif.
- Install Blood untuk Windows x86-64 sesuai panduan resmi; verifikasi `blood --version`.
- Verifikasi toolchain LLVM, Visual Studio C++ Build Tools, Windows SDK.
- Jalankan `psql` test koneksi dan `SELECT version();`.

### Phase 1: Database
- Jalankan bootstrap dan migration SQL.
- Buat least-privilege role; uji SELECT/INSERT/UPDATE dan pastikan DDL ditolak.
- Siapkan backup + restore test.

### Phase 2: Blood API + PostgreSQL
- Implement `GET /health/live`, `GET /health/ready`.
- Implement koneksi `sql.pg` pool dan query parameterized.
- Implement `/ingest/samples` dan idempotent transactions.
- Uji DB unavailable, retry, rollback, duplicate payload.

### Phase 3: Windows collector
- Implement Windows metrics adapter (PDH/Windows API FFI).
- Uji unit conversion, counter reset, reboot, multi-volume, virtual NIC.
- Sampling 10 detik dan bounded buffer.

### Phase 4: Frontend
- Build cards, charts, host selector, alert list, responsive design.
- Connect API, implement polling, error states, time range.

### Phase 5: Security & operations
- Authn/authz untuk dashboard dan agent; reverse proxy TLS bila remote.
- Service restart policy, structured logging tanpa secret, monitoring health.
- Retention job, index maintenance, backup, alert tuning.

## 10. Monitoring alert rules

| Rule | Default rekomendasi | Evaluasi |
|---|---|---|
| CPU high | > 85% | 3 sampel berturut-turut |
| RAM high | > 90% | 3 sampel berturut-turut |
| Disk high | > 85% per volume | 3 sampel berturut-turut |
| Host stale | last seen > 30 detik | Evaluasi server setiap 10 detik |

Gunakan hysteresis (misalnya clear CPU di bawah 75%) agar alert tidak berulang. Threshold di atas merupakan **nilai desain awal**, bukan rekomendasi universal.

## 11. Retention dan kapasitas

Dengan interval 10 detik: 6 sampel/menit = 8.640 sampel/host/hari; 30 hari = 259.200 sampel/host, sebelum child disk/network. Untuk 100 host, sekitar 25,92 juta baris metric_samples/30 hari, belum termasuk indeks dan child rows.

- Retain raw 30 hari, rollup 1 menit 180 hari (opsi desain).
- Untuk volume besar, gunakan partisi waktu bulanan/harian dan hapus partisi lama setelah backup sesuai kebijakan.
- Hindari `DELETE` jutaan baris sekaligus; gunakan batch atau drop partition.
- Monitor DB size, WAL, autovacuum, index bloat, latency insert.

Contoh cleanup untuk lab kecil (gunakan batch di produksi):

```sql
DELETE FROM monitor.metric_samples WHERE sampled_at < now() - INTERVAL '30 days';
```

## 12. Verifikasi SQL

```sql
SELECT current_database(), inet_server_port();
SELECT COUNT(*) AS hosts FROM monitor.hosts;
SELECT COUNT(*) AS samples FROM monitor.metric_samples;
SELECT h.hostname, max(m.sampled_at) AS latest_sample
FROM monitor.hosts h LEFT JOIN monitor.metric_samples m USING (host_id)
GROUP BY h.hostname ORDER BY h.hostname;
SELECT pg_size_pretty(pg_total_relation_size('monitor.metric_samples')) AS samples_size;
```

Verifikasi koneksi dari PowerShell:

```powershell
Test-NetConnection 127.0.0.1 -Port 5006
psql -h 127.0.0.1 -p 5006 -U postgres -d bloddb -c "SELECT current_database(), inet_server_port();"
```

## 13. Test & acceptance criteria

- [ ] API health live dan ready mengembalikan status berbeda saat DB down.
- [ ] Collector menulis sample nyata (bukan synthetic) ke PostgreSQL.
- [ ] Sample timestamp UTC dan dedup tidak menggandakan baris.
- [ ] Grafik menampilkan histori yang cocok dengan query SQL.
- [ ] Tidak ada password di Git, log, URL browser, atau JSON API.
- [ ] Disk multi-volume dan NIC multi-interface bekerja.
- [ ] Host offline/stale terdeteksi dengan benar.
- [ ] Retention dan backup/restore sudah diuji.
- [ ] Access control dan TLS diuji sebelum remote deployment.
- [ ] Windows executable berhasil dibangun dan dijalankan pada target.

## 14. Risiko dan keputusan

1. **Blood pre-alpha:** pin compiler/package version; sediakan regression test untuk upgrade.
2. **Windows experimental:** jalankan spike build lebih dulu; bila gagal, alternatif sementara adalah collector PowerShell/Windows service yang mengirim JSON ke Blood API, sambil mempertahankan Blood backend.
3. **Crypto/TLS unaudited:** jangan expose langsung ke internet; gunakan gateway/proxy yang matang dan teruji.
4. **Postgres superuser:** gunakan hanya untuk bootstrap, aplikasi memakai `blod_app`.
5. **Password:** disediakan pengguna tetapi sengaja tidak di-hardcode; rotasi sebelum digunakan di luar lab.
6. **Database host:** diasumsikan `127.0.0.1`, karena alamat server belum ditentukan.

## 15. Referensi

- Blood official repository: https://github.com/anomalyco/blood
- Blood Windows bootstrap: https://github.com/anomalyco/blood/blob/dev/docs/windows-bootstrap.md
- Blood HTTP package: https://github.com/anomalyco/blood/tree/dev/pkg/http
- Blood PostgreSQL SQL adapter: https://github.com/anomalyco/blood/blob/dev/pkg/sql/pg/README.md
- Blood PostgreSQL client: https://github.com/anomalyco/blood/tree/dev/pkg/pg

---
**Deliverable ini adalah spesifikasi teknis lengkap dan SQL awal, bukan source code full-stack yang sudah build.**
