# BLOOD Unified Infrastructure & Database Monitoring V2

**Status:** Spesifikasi lengkap pengembangan, bukan aplikasi yang sudah terimplementasi.  
**Target:** Web dashboard Windows, backend Blood, PostgreSQL central store.  
**Database:** `bloddb` | **Port:** `5006` | **Setup user:** `postgres` | **Host:** `127.0.0.1` (asumsi, ubah bila remote).  
**Password:** gunakan secret yang sudah diberikan melalui environment/secret manager, jangan hardcode ke source atau dokumen. Rotasi sebelum production.

## 1. Visi dan cakupan

Satu platform monitoring untuk Windows/Linux, database on-premises, cloud managed dan SaaS/DBaaS. Mendukung inventory, health, performance, capacity, alerts, history, reports, multi-host dan multi-engine. Semua database yang disebut adalah **target adapter**, bukan konektor yang telah selesai.

### MVP
- CPU, RAM, disk, network, uptime host; collector interval default 10 detik.
- PostgreSQL on-prem sebagai adapter database pertama; metrics: connections, activity, database size, locks, replication bila diizinkan.
- Historis PostgreSQL, grafik per 1 menit, raw retention 30 hari (configurable).
- UI modern dark blue-black neon, responsive, accessible.
- Tambah resource melalui wizard terpisah menurut deployment mode.
- Health status `healthy`, `warning`, `critical`, `offline`, `unsupported`, `paused`.

## 2. Arsitektur

```text
Windows/Linux Collectors ----\
On-Prem DB Adapters ----------+--> Blood HTTP API --> PostgreSQL bloddb:5006
Cloud Provider API Bridges ---+          |                   |
SaaS/DBaaS API Bridges -------/          +--> Alerts          +--> Historical queries
                                         |
                             Browser UI (Blood ui.web candidate)
                             http://127.0.0.1:8080
```

- Collector membaca metric melalui read-only database query, Windows performance counters, vendor API, atau exporter bridge.
- Normalisasi units, timestamp UTC, metadata, labels, engine, provider, deployment mode.
- HTTP API melakukan validation, authentication, rate limiting, pagination dan RBAC.
- Ingest menggunakan prepared statements, transaksi dan connection pool.
- UI menggunakan API yang sama untuk host, database dan alerts.
- Jika API browser `ui.web` belum memenuhi kebutuhan komponen, fallback HTML/CSS/JS dengan Blood HTTP backend. **Jangan mencampur `pkg/ui` native desktop dengan `ui.web` browser**.

## 3. Navigasi dan resource menu

| Main menu | Submenu |
|---|---|
| Overview | Global Dashboard, Resource Health, Capacity Summary |
| Infrastructure | Windows, Linux, Hosts, Network, Collector Status |
| Databases | All Databases, On-Premises, Cloud Managed, SaaS/DBaaS, Custom |
| Database Performance | Queries, Sessions, Locks, Replication, Storage, Backups, Availability |
| Add Resource | Add Host, **Add Database**, Import Inventory |
| Alerts | Active, History, Rules, Notifications |
| Reports | Availability, Capacity, Performance, SLA, Export |
| Administration | Credentials, Integrations, Users & Roles, Audit, Retention |

Sidebar collapsible, top bar search/filter/time range, breadcrumbs, environment selector, global status. Setiap halaman wajib memiliki loading, empty, stale, error dan permission-denied states.

## 4. Database engine coverage: target

| Category | Engines/platforms | Monitoring mechanism |
|---|---|---|
| On-Prem RDBMS | PostgreSQL, EDB, Oracle RAC/Exadata, SQL Server, MySQL, MariaDB, DB2 | SQL read-only, admin views, OS agent |
| Distributed / MPP | Greenplum, CockroachDB, YugabyteDB, TiDB | SQL + cluster API |
| NoSQL | MongoDB, Redis, Aerospike, Cassandra, Couchbase | Native protocol, metrics exporter, admin API |
| Analytics / Search | ClickHouse, Elasticsearch, OpenSearch | SQL/HTTP/vendor API |
| Cloud Managed | AWS RDS/Aurora, Azure SQL, Azure PostgreSQL/MySQL, Google Cloud SQL/AlloyDB, OCI DB, TencentDB/CynosDB | Provider monitoring API + optional DB login |
| SaaS / DBaaS | MongoDB Atlas, Supabase, Neon, PlanetScale, Aiven, Snowflake, Databricks SQL | Provider API, telemetry, optional SQL |
| Custom | REST, SQL, Prometheus/OpenMetrics, JDBC/ODBC bridge | Configured adapter |

**Capability-aware monitoring:** jika sebuah metric tidak didukung, tidak diizinkan, atau belum terkumpul, tampilkan `Unsupported`, `Unauthorized`, atau `No data`, bukan nilai 0. Kemampuan berbeda menurut provider, tier, version dan privilege.

## 5. Add Database Wizard: empat mode terpisah

### Step 1: Choose Deployment Mode

Empat kartu pilihan:

1. **On-Premises / Self-Hosted**: physical, VM, Kubernetes, private cloud.
2. **Cloud Managed**: AWS, Azure, GCP, OCI, Tencent Cloud.
3. **SaaS / DBaaS**: Atlas, Neon, Supabase, Snowflake dan provider API-first.
4. **Custom Integration**: SQL, REST, Prometheus, exporter.

Mode disimpan sebagai `deployment_mode` terpisah dari `engine_type` dan `provider`. PostgreSQL bisa on-prem, RDS, Cloud SQL, atau Supabase.

### Step 2: Choose Engine & Provider
Searchable cards, logo/label, engine version, provider, badge `Supported`, `Experimental`, `Planned`; pilih engine lalu provider.

### Step 3: Connection & Authentication

**On-Prem form:** Display Name, Environment, Engine, Host/IP, Port, Database/SID/Service, Username, Auth Type, Secret Reference, TLS/CA, Collector, Tags. Engine-specific: Oracle SCAN/RAC, SQL Server instance, MongoDB replica set, Redis Sentinel, Aerospike seed/namespace.

**Cloud Managed form:** Provider, Account/Subscription/Project, Region, Resource ID, Endpoint (optional), Cloud Identity/Role, API Permissions, optional SQL Read-Only Credentials, Secret Reference, TLS, Tags. Provider API access dan database login dipisahkan.

**SaaS form:** Provider, Organization/Workspace, Project/Cluster ID, Region, API URL, OAuth/API Token Secret Reference, Scopes, optional SQL Endpoint, Rate Limit, Tags. Host/port tidak wajib untuk API-only SaaS.

**Custom form:** Adapter Type, URL/endpoint, method, auth reference, response metric mapping, units, sampling interval, timeout, health expression. Mapping deklaratif, tanpa arbitrary code execution.

### Step 4: Monitoring Profile
Interval, enabled collectors, query metrics, storage, replication, availability, thresholds, retention, read-only privileges, API budget.

### Step 5: Test & Validate
Network reachability, TLS certificate, authentication, permission checks, engine version, capability discovery. Error harus aman (tanpa password/token), spesifik, dan menyertakan correlation ID. Test tidak menyimpan resource permanen.

### Step 6: Review & Save
Summary masked, Save Draft, Create Resource, audit event, start collector. Jika mode diubah saat form sudah terisi, minta keputusan tentang field yang tidak kompatibel. Credential tidak pernah dikirim kembali ke browser setelah tersimpan.

## 6. Modern UI: Build a user interface in Blood

Reference: https://blood.so/project/guide-native-interfaces/

Panduan membedakan `ui` (desktop), `tui` (terminal) dan `ui.web` (browser). Untuk project ini pilih **browser-first**. `pkg/ui` native dapat menjadi companion desktop app di masa depan, bukan UI web utama.

### Design tokens

| Token | Value |
|---|---|
| Background | `#070D1B` |
| Surface | `#101C31` |
| Elevated surface | `#172743` |
| Primary cyan | `#25C8FF` |
| Accent violet | `#7A75FF` |
| Text | `#EAF4FF` |
| Muted | `#9AB0C8` |
| Success | `#25D3A0` |
| Warning | `#FFC857` |
| Critical | `#FF657B` |
| Card radius | `16px` |
| Spacing | 8px grid |

### Components
Sidebar, topbar, KPI cards, chart, sortable/paginated data grid, badges, tabs, search, select, modal, toast, skeleton, drawer, stepper, password field, connection test result, alert timeline, capability badges.

### Responsive layout
- Desktop: 12-column grid, 256px sidebar expanded / 72px collapsed.
- Tablet: 8 columns, collapsible sidebar.
- Mobile: 4 columns, drawer navigation, 1–2 KPI columns, compact inventory cards.
- Visible form labels, keyboard focus, ARIA status, accessible contrast, readable units.

### Page blueprints

**Overview:** global resource counts, health status, CPU/RAM/DB latency timeline, active alerts, recent changes, collector health.

**Database Inventory:** tabs All / On-Prem / Cloud Managed / SaaS / Custom; filters Engine, Provider, Environment, Status; table Name, Engine, Mode, Provider, Region, Health, Last Seen, Actions; prominent `+ Add Database`.

**Database Detail:** title, engine badge, deployment badge, health; tabs Overview / Performance / Queries / Sessions / Locks / Replication / Storage / Backups / Settings. Show only capabilities supported by adapter.

**Add Database:** six-step horizontal stepper, mode-specific form, contextual permission requirements, Back / Save Draft / Continue / Test / Finish.

## 7. PostgreSQL setup

| Setting | Value |
|---|---|
| Host | `127.0.0.1` (assumed) |
| Port | `5006` |
| DB | `bloddb` |
| Bootstrap user | `postgres` |
| Runtime user | `blod_app` (recommended) |
| Password | Secret manager or environment; never in code |

```powershell
$env:BLOOD_DB_HOST = '127.0.0.1'
$env:BLOOD_DB_PORT = '5006'
$env:BLOOD_DB_NAME = 'bloddb'
$env:BLOOD_DB_USER = 'blod_app'
$env:BLOOD_DB_PASSWORD = Read-Host 'DB password'
$env:BLOOD_HTTP_BIND = '127.0.0.1'
$env:BLOOD_HTTP_PORT = '8080'
Test-NetConnection 127.0.0.1 -Port 5006
psql -h 127.0.0.1 -p 5006 -U postgres -d bloddb -c "SELECT current_database(), inet_server_port();"
```

Create database once as administrator, if not already present:

```sql
-- Run against maintenance database postgres, outside a transaction.
CREATE DATABASE bloddb;
```

Do not rerun CREATE DATABASE if it exists. Use `\password blod_app` in psql to set the runtime role password without exposing it in SQL history.

## 8. PostgreSQL schema (initial + V2)

Run against `bloddb` as schema owner. This is a fresh-install schema. For existing installations, apply only missing tables via controlled migration.

```sql
BEGIN;
CREATE SCHEMA IF NOT EXISTS monitor;

CREATE TABLE IF NOT EXISTS monitor.hosts (
 host_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 hostname TEXT NOT NULL UNIQUE,
 os_name TEXT, last_seen_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS monitor.metric_samples (
 sample_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 host_id BIGINT NOT NULL REFERENCES monitor.hosts(host_id) ON DELETE CASCADE,
 sampled_at TIMESTAMPTZ NOT NULL,
 cpu_percent NUMERIC(5,2) CHECK (cpu_percent BETWEEN 0 AND 100),
 ram_total_bytes BIGINT CHECK (ram_total_bytes >= 0),
 ram_used_bytes BIGINT CHECK (ram_used_bytes >= 0),
 uptime_seconds BIGINT CHECK (uptime_seconds >= 0),
 UNIQUE(host_id, sampled_at)
);
CREATE INDEX IF NOT EXISTS idx_host_samples_time ON monitor.metric_samples(host_id,sampled_at DESC);
CREATE TABLE IF NOT EXISTS monitor.disk_samples (
 sample_id BIGINT REFERENCES monitor.metric_samples(sample_id) ON DELETE CASCADE,
 volume_name TEXT NOT NULL, total_bytes BIGINT NOT NULL CHECK(total_bytes>=0),
 free_bytes BIGINT NOT NULL CHECK(free_bytes>=0 AND free_bytes<=total_bytes),
 PRIMARY KEY(sample_id,volume_name)
);
CREATE TABLE IF NOT EXISTS monitor.network_samples (
 sample_id BIGINT REFERENCES monitor.metric_samples(sample_id) ON DELETE CASCADE,
 interface_name TEXT NOT NULL,
 rx_bytes_per_sec NUMERIC(20,2) NOT NULL CHECK(rx_bytes_per_sec>=0),
 tx_bytes_per_sec NUMERIC(20,2) NOT NULL CHECK(tx_bytes_per_sec>=0),
 PRIMARY KEY(sample_id,interface_name)
);

CREATE TABLE IF NOT EXISTS monitor.database_resources (
 resource_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 display_name TEXT NOT NULL UNIQUE,
 engine_type TEXT NOT NULL,
 deployment_mode TEXT NOT NULL CHECK(deployment_mode IN ('onprem','cloud_managed','saas','custom')),
 provider TEXT, environment TEXT NOT NULL DEFAULT 'dev', region TEXT,
 endpoint_host TEXT, endpoint_port INTEGER CHECK(endpoint_port BETWEEN 1 AND 65535),
 database_name TEXT, external_resource_id TEXT,
 auth_type TEXT, secret_ref TEXT, tls_mode TEXT,
 collector_id TEXT, monitoring_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
 connection_config JSONB NOT NULL DEFAULT '{}'::jsonb,
 tags JSONB NOT NULL DEFAULT '{}'::jsonb,
 status TEXT NOT NULL DEFAULT 'pending',
 last_checked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_db_resources_mode ON monitor.database_resources(deployment_mode,engine_type);
CREATE TABLE IF NOT EXISTS monitor.database_capabilities (
 resource_id BIGINT NOT NULL REFERENCES monitor.database_resources(resource_id) ON DELETE CASCADE,
 capability_key TEXT NOT NULL,
 capability_status TEXT NOT NULL CHECK(capability_status IN ('supported','unsupported','unauthorized','unknown')),
 checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(resource_id,capability_key)
);
CREATE TABLE IF NOT EXISTS monitor.database_metric_samples (
 metric_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 resource_id BIGINT NOT NULL REFERENCES monitor.database_resources(resource_id) ON DELETE CASCADE,
 sampled_at TIMESTAMPTZ NOT NULL, metric_key TEXT NOT NULL,
 dimension_key TEXT NOT NULL DEFAULT '', metric_value DOUBLE PRECISION NOT NULL,
 unit TEXT NOT NULL, source_type TEXT NOT NULL,
 CONSTRAINT finite_metric CHECK (metric_value > '-Infinity'::float8 AND metric_value < 'Infinity'::float8),
 UNIQUE(resource_id,sampled_at,metric_key,dimension_key)
);
CREATE INDEX IF NOT EXISTS idx_db_metric_time ON monitor.database_metric_samples(resource_id,sampled_at DESC);
CREATE TABLE IF NOT EXISTS monitor.alert_rules (
 rule_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 rule_name TEXT NOT NULL UNIQUE, metric_key TEXT NOT NULL,
 threshold NUMERIC(12,2) NOT NULL, enabled BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS monitor.alert_events (
 event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 rule_id BIGINT REFERENCES monitor.alert_rules(rule_id),
 resource_kind TEXT NOT NULL, resource_id BIGINT NOT NULL,
 opened_at TIMESTAMPTZ NOT NULL DEFAULT now(), closed_at TIMESTAMPTZ,
 peak_value NUMERIC(12,2)
);
CREATE TABLE IF NOT EXISTS monitor.connection_tests (
 test_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 resource_id BIGINT REFERENCES monitor.database_resources(resource_id) ON DELETE SET NULL,
 tested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 outcome TEXT NOT NULL CHECK(outcome IN ('success','failed','partial')),
 error_code TEXT, safe_message TEXT
);
CREATE TABLE IF NOT EXISTS monitor.audit_events (
 audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(), actor_id TEXT NOT NULL,
 action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT,
 safe_details JSONB NOT NULL DEFAULT '{}'::jsonb
);
COMMIT;
```

`connection_config`, tags, monitoring_profile dan audit **tidak boleh mengandung secrets**. `secret_ref` hanya pointer ke vault. Gunakan role runtime berprivilege minimum; role `postgres` hanya bootstrap.

## 9. Ingestion & retention

- Collector mengambil sample, normalisasi UTC dan unit; network bytes/sec dihitung dari delta counter/elapsed seconds.
- Backend upsert inventory, insert sample dan child rows dalam satu transaksi.
- Dedup dengan unique keys; retry transient failure dengan backoff/jitter dan bounded local queue.
- Default raw 30 hari, rollup 1 menit 180 hari (rancangan); untuk skala besar gunakan time partitioning.
- Status host stale jika last sample >30 detik (nilai awal, configurable).
- Untuk 10-second sampling: 8.640 host samples/hari/host, 259.200 per 30 hari/host, sebelum disk/network child rows.

### SQL time-series

```sql
SELECT date_bin(INTERVAL '1 minute',sampled_at,TIMESTAMPTZ '2000-01-01 00:00:00+00') bucket,
 AVG(metric_value) avg_value
FROM monitor.database_metric_samples
WHERE resource_id=$1 AND metric_key=$2 AND sampled_at >= $3 AND sampled_at < $4
GROUP BY bucket ORDER BY bucket;
```

### Verification

```sql
SELECT current_database(), inet_server_port();
SELECT count(*) FROM monitor.database_resources;
SELECT deployment_mode, count(*) FROM monitor.database_resources GROUP BY deployment_mode;
SELECT count(*) FROM monitor.database_metric_samples;
SELECT pg_size_pretty(pg_total_relation_size('monitor.database_metric_samples'));
```

## 10. REST API contract (to implement)

| Method | Path | Function |
|---|---|---|
| GET | `/api/v1/health/live` | Process liveness |
| GET | `/api/v1/health/ready` | DB/collector readiness |
| GET | `/api/v1/hosts` | Host inventory |
| GET | `/api/v1/hosts/{id}/metrics` | Host history |
| GET | `/api/v1/database/engines` | Adapter/provider catalog |
| GET | `/api/v1/database/resources` | Database inventory/filter |
| POST | `/api/v1/database/resources` | Create database resource |
| GET | `/api/v1/database/resources/{id}` | Detail and capability status |
| PATCH | `/api/v1/database/resources/{id}` | Update safe config |
| POST | `/api/v1/database/resources/test` | Test unsaved config |
| POST | `/api/v1/database/resources/{id}/test` | Test saved resource |
| POST | `/api/v1/database/resources/{id}/pause` | Pause monitoring |
| POST | `/api/v1/database/resources/{id}/resume` | Resume monitoring |
| GET | `/api/v1/database/resources/{id}/metrics` | Historical metrics |
| GET | `/api/v1/database/resources/{id}/capabilities` | Supported features |
| GET | `/api/v1/alerts` | Alert history/current |
| GET | `/api/v1/audit` | Audit trail, admin only |

### Example Add Database JSON (illustrative)

```json
{
 "display_name":"Production PostgreSQL",
 "deployment_mode":"onprem",
 "engine_type":"postgresql",
 "provider":"self_hosted",
 "environment":"prod",
 "endpoint_host":"db.internal.example",
 "endpoint_port":5432,
 "database_name":"appdb",
 "auth_type":"password",
 "secret_ref":"vault://monitoring/postgresql/prod-appdb",
 "tls_mode":"verify-full",
 "monitoring_profile":{"interval_seconds":30,"collect_query_stats":true}
}
```

No plaintext password, arbitrary SQL, arbitrary code or unrestricted target URL. Enforce per-mode validation, authorization, SSRF prevention for custom endpoint, safe errors, request limits, rate limits and audit.

## 11. Adapter interface (conceptual)

```text
capabilities() -> CapabilitySet
validate_config(config) -> ValidationResult
test_connection(config, secret_ref) -> ConnectionTest
collect_health(target) -> HealthSample
collect_metrics(target, capabilities) -> MetricBatch
collect_query_stats(target) -> Optional<QueryStats>
collect_replication(target) -> Optional<ReplicationStats>
collect_topology(target) -> Optional<TopologySnapshot>
```

Use SQL read-only, cloud APIs, native protocol, HTTP or isolated bridge. Different adapters need different privileges and metrics. Capability detection controls which UI tabs appear. **This is an interface design, not verified Blood syntax.**

## 12. Suggested project structure

```text
blod-monitoring/
  README.md
  package.blood
  .env.example
  src/
    main.blood
    config.blood
    api/{routes,database_routes,validation}.blood
    db/{pool,repository}.blood
    collectors/{windows,linux,scheduler}.blood
    database/
      inventory.blood
      capabilities.blood
      adapters/{contract,postgres,mysql,sqlserver,oracle,mongodb,redis,aerospike}.blood
      bridges/{cloud_provider,saas_api,custom_exporter}.blood
    security/{secrets,rbac,audit}.blood
  web/
    components/{sidebar,topbar,kpi,chart,datagrid,stepper,connection_form}
    pages/{overview,hosts,databases,database_detail,add_database,alerts,reports}
    theme/{tokens,layout}
  sql/
    001_init.sql
    002_alerts.sql
    003_database_resources.sql
  tests/{ingest,api,adapters,ui}
  ops/{windows_service,backup_restore,security}
```

Directory names are design targets; generate actual Blood packages/modules after checking installed compiler API.

## 13. Development phases

| Priority | Deliverable | Acceptance |
|---|---|---|
| P0 | Blood Windows build, PostgreSQL schema, host collector, PostgreSQL on-prem adapter, web UI | Real metrics persisted and charted |
| P1 | MySQL/MariaDB, SQL Server, Oracle, multi-host inventory | Connection test + capability-aware metrics |
| P2 | AWS RDS/Aurora, Azure, GCP, OCI, Tencent | Cloud identity/API metrics |
| P3 | MongoDB, Redis, Aerospike, DB2, Greenplum | Native/exporter adapters |
| P4 | Atlas, Supabase, Neon, Snowflake, Databricks SQL | SaaS token scopes and rate limits |
| P5 | Custom REST/OpenMetrics, plugin SDK | Secure adapter mapping and audit |

### Testing checklist

- [ ] All four Add Database modes show distinct fields.
- [ ] SaaS API-only resources save without host/port.
- [ ] Cloud provider auth is separate from SQL auth.
- [ ] Test Connection does not persist secret or mutate target database.
- [ ] Database Inventory filters by mode/engine/provider/status.
- [ ] Unsupported metric displays correct capability state.
- [ ] Host and database samples persist in PostgreSQL port 5006.
- [ ] API enforces authentication, RBAC, validation and safe errors.
- [ ] UI is responsive and keyboard accessible.
- [ ] Historical charts match SQL queries and timestamps.
- [ ] Backup/restore, retention, collector retry and offline states tested.
- [ ] Blood code compiled and run on target Windows before release.

## 14. Technical and security caveats

- Blood is early pre-alpha and Windows support is experimental; pin compiler version and regression-test upgrades.
- Blood cryptography/TLS components are early and not all audited. Do not expose experimental API directly to public internet. Use trusted reverse proxy and appropriate authentication/TLS for remote access.
- Do not run monitoring with database superuser. Prefer read-only database identities and separate ingestion role for central PostgreSQL.
- No credentials in Git, docs, logs, browser responses or sample JSON. Rotate the supplied setup password before production.
- For SaaS, billing, CPU and deep query metrics may be unavailable due to service tier/API scope.
- `ui.web` requires evaluation against actual release API; use standards-based frontend fallback if necessary.

## 15. References

- [Build a user interface in Blood](https://blood.so/project/guide-native-interfaces/)
- [Blood native UI documentation](https://github.com/anomalyco/blood/blob/dev/pkg/ui/README.md)
- [Blood repository and version warnings](https://github.com/anomalyco/blood)
- [Blood HTTP package](https://github.com/anomalyco/blood/tree/dev/pkg/http)
- [Blood PostgreSQL SQL adapter](https://github.com/anomalyco/blood/blob/dev/pkg/sql/pg/README.md)
- [Blood Windows guide](https://github.com/anomalyco/blood/blob/dev/docs/windows-bootstrap.md)

**Result:** satu unified monitoring platform, resource inventory terpisah, empat mode Add Database, modern Blood-inspired UI, central PostgreSQL storage dan roadmap adapter bertahap.
