# blod-monitoring

BLOOD Unified Infrastructure & Database Monitoring V2 — project scaffold.

**Status:** Specification-driven scaffold (not a production implementation).
**Target:** Windows/Linux, Blood backend (`.blood`), central PostgreSQL `bloddb` on port `5006`, browser-first web UI on port `8080`.

## Environment

See `.env.example`. Never store passwords in source control or docs; supply them via secret manager/environment at runtime.

```
BLOOD_DB_HOST=127.0.0.1
BLOOD_DB_PORT=5006
BLOOD_DB_NAME=bloddb
BLOOD_DB_USER=blod_app
BLOOD_DB_PASSWORD=<from secret manager>
BLOOD_HTTP_BIND=127.0.0.1
BLOOD_HTTP_PORT=8080
BLOOD_COLLECTOR_INTERVAL=10s
```

## Bootstrap

1. Install Blood for Windows x86-64 (`blood --version`).
2. Create database `bloddb` once as `postgres` on port `5006`.
3. Apply schema: `sql/001_init.sql`, then `sql/002_database_resources.sql`.
4. Create least-privilege role `blod_app` (SELECT/INSERT on `monitor` schema only; no DDL).

## Project structure

```
src/           main.blood, config.blood, api/, db/, collectors/, database/, security/
web/           index.html, styles.css, app.js, components/, pages/, theme/
sql/           migration DDL
tests/         ingest, api, adapters, ui tests
ops/           windows-service, backup_restore, security docs
```

## Run

Run `./run-monitoring.sh` from the repository root. The script launches the Blood backend (`blood run src/main.blood`) when the Blood CLI is available. The files in `web/` are a static UI fallback and are not served by the launcher; they require a separate static server for preview only.

## Web UI preview

Serve `web/` over HTTP and open it in a browser (for example, `python -m http.server 8081 --directory web`). The UI calls `http://127.0.0.1:8080/api/v1`; configure the API's CORS policy if the UI and API use different origins. The sign-in screen is only a preview gate: it does not authenticate users or send credentials. Authentication must be implemented by the backend before production use.

## Security

- No credentials in Git, docs, logs, browser responses, or sample JSON.
- `secret_ref` is a vault pointer only; plaintext secrets never stored.
- Role `postgres` is bootstrap-only; runtime uses minimum-privilege `blod_app`.
- Do not expose experimental Blood HTTP/TLS directly to the public internet; use a trusted reverse proxy.