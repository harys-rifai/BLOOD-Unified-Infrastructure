BEGIN;

CREATE TABLE IF NOT EXISTS monitor.database_resources (
  resource_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  display_name TEXT NOT NULL UNIQUE,
  engine_type TEXT NOT NULL,
  deployment_mode TEXT NOT NULL CHECK (deployment_mode IN ('onprem','cloud_managed','saas','custom')),
  provider TEXT,
  environment TEXT NOT NULL DEFAULT 'dev',
  region TEXT,
  endpoint_host TEXT,
  endpoint_port INTEGER CHECK (endpoint_port BETWEEN 1 AND 65535),
  database_name TEXT,
  external_resource_id TEXT,
  auth_type TEXT,
  secret_ref TEXT,
  tls_mode TEXT,
  collector_id TEXT,
  monitoring_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  connection_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  tags JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('healthy','warning','critical','offline','unsupported','paused','pending')),
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_db_resources_mode ON monitor.database_resources(deployment_mode, engine_type);

CREATE TABLE IF NOT EXISTS monitor.database_capabilities (
  resource_id BIGINT NOT NULL REFERENCES monitor.database_resources(resource_id) ON DELETE CASCADE,
  capability_key TEXT NOT NULL,
  capability_status TEXT NOT NULL CHECK (capability_status IN ('supported','unsupported','unauthorized','unknown')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (resource_id, capability_key)
);

CREATE TABLE IF NOT EXISTS monitor.database_metric_samples (
  metric_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resource_id BIGINT NOT NULL REFERENCES monitor.database_resources(resource_id) ON DELETE CASCADE,
  sampled_at TIMESTAMPTZ NOT NULL,
  metric_key TEXT NOT NULL,
  dimension_key TEXT NOT NULL DEFAULT '',
  metric_value DOUBLE PRECISION NOT NULL,
  unit TEXT NOT NULL,
  source_type TEXT NOT NULL,
  CONSTRAINT finite_metric CHECK (metric_value > '-Infinity'::float8 AND metric_value < 'Infinity'::float8),
  UNIQUE (resource_id, sampled_at, metric_key, dimension_key)
);
CREATE INDEX IF NOT EXISTS idx_db_metric_time ON monitor.database_metric_samples(resource_id, sampled_at DESC);

COMMIT;
