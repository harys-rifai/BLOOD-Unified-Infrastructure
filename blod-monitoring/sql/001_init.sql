BEGIN;
CREATE SCHEMA IF NOT EXISTS monitor;

CREATE TABLE IF NOT EXISTS monitor.hosts (
  host_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hostname TEXT NOT NULL UNIQUE,
  display_name TEXT,
  os_name TEXT,
  agent_version TEXT,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ,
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
  CONSTRAINT ram_used_lte_total CHECK (
    ram_used_bytes IS NULL OR ram_total_bytes IS NULL OR ram_used_bytes <= ram_total_bytes
  ),
  UNIQUE (host_id, sampled_at)
);
CREATE INDEX IF NOT EXISTS idx_samples_host_time ON monitor.metric_samples(host_id, sampled_at DESC);

CREATE TABLE IF NOT EXISTS monitor.disk_samples (
  sample_id BIGINT NOT NULL REFERENCES monitor.metric_samples(sample_id) ON DELETE CASCADE,
  volume_name TEXT NOT NULL,
  total_bytes BIGINT NOT NULL CHECK (total_bytes >= 0),
  free_bytes BIGINT NOT NULL CHECK (free_bytes >= 0 AND free_bytes <= total_bytes),
  PRIMARY KEY (sample_id, volume_name)
);

CREATE TABLE IF NOT EXISTS monitor.network_samples (
  sample_id BIGINT NOT NULL REFERENCES monitor.metric_samples(sample_id) ON DELETE CASCADE,
  interface_name TEXT NOT NULL,
  rx_bytes_per_sec NUMERIC(20,2) NOT NULL CHECK (rx_bytes_per_sec >= 0),
  tx_bytes_per_sec NUMERIC(20,2) NOT NULL CHECK (tx_bytes_per_sec >= 0),
  PRIMARY KEY (sample_id, interface_name)
);

CREATE TABLE IF NOT EXISTS monitor.alert_rules (
  rule_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_name TEXT NOT NULL UNIQUE,
  metric_key TEXT NOT NULL,
  threshold NUMERIC(12,2) NOT NULL,
  consecutive_samples INT NOT NULL DEFAULT 3 CHECK (consecutive_samples > 0),
  enabled BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS monitor.alert_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_id BIGINT REFERENCES monitor.alert_rules(rule_id),
  resource_kind TEXT NOT NULL,
  resource_id BIGINT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  peak_value NUMERIC(12,2),
  CHECK (closed_at IS NULL OR closed_at >= opened_at)
);
CREATE INDEX IF NOT EXISTS idx_alert_events_resource_open ON monitor.alert_events(resource_kind, resource_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS monitor.connection_tests (
  test_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resource_id BIGINT,
  tested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  outcome TEXT NOT NULL CHECK (outcome IN ('success','failed','partial')),
  error_code TEXT,
  safe_message TEXT
);

CREATE TABLE IF NOT EXISTS monitor.audit_events (
  audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  safe_details JSONB NOT NULL DEFAULT '{}'::jsonb
);
COMMIT;
