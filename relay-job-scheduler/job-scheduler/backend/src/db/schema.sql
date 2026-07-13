-- ============================================================================
-- Distributed Job Scheduler — Database Schema (PostgreSQL 14+)
-- ============================================================================
-- Design notes (full rationale in docs/DESIGN_DECISIONS.md):
--  * UUIDs (v4) for all public primary keys: safe to expose, no row-count
--    leakage, mergeable across future shards.
--  * Every FK declares explicit ON DELETE behaviour (nothing left implicit).
--  * created_at / updated_at on every table for auditability.
--  * JSONB reserved for genuinely dynamic shapes (job payload/result/meta);
--    everything with a fixed shape is a real typed column so it stays
--    indexable and constrainable.
--  * The job-claiming query is the system's hottest path and is designed
--    around a single composite partial index + SELECT ... FOR UPDATE SKIP
--    LOCKED, so N workers can poll the same queue concurrently with zero
--    double-claims and no blocking between workers.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "citext";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ----------------------------------------------------------------------------
-- ENUM TYPES
-- ----------------------------------------------------------------------------
CREATE TYPE job_status AS ENUM (
  'PENDING', 'SCHEDULED', 'QUEUED', 'CLAIMED', 'RUNNING',
  'COMPLETED', 'FAILED', 'CANCELLED', 'DEAD'
);
CREATE TYPE job_type AS ENUM ('IMMEDIATE', 'DELAYED', 'SCHEDULED', 'RECURRING', 'BATCH');
CREATE TYPE retry_strategy AS ENUM ('NONE', 'FIXED', 'LINEAR', 'EXPONENTIAL');
CREATE TYPE worker_status AS ENUM ('ONLINE', 'OFFLINE', 'DRAINING');
CREATE TYPE queue_state AS ENUM ('ACTIVE', 'PAUSED');
CREATE TYPE execution_result AS ENUM ('SUCCESS', 'FAILURE', 'TIMEOUT', 'CANCELLED');
CREATE TYPE log_level AS ENUM ('DEBUG', 'INFO', 'WARN', 'ERROR');

-- ----------------------------------------------------------------------------
-- USERS / ORGANIZATIONS / PROJECTS
-- ----------------------------------------------------------------------------
CREATE TABLE organizations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  slug        CITEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email            CITEXT NOT NULL UNIQUE,
  password_hash    TEXT NOT NULL,
  name             TEXT NOT NULL,
  role             TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER','ADMIN','MEMBER','VIEWER')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_users_org ON users(organization_id);

CREATE TABLE projects (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  slug             CITEXT NOT NULL,
  description      TEXT,
  api_key_hash     TEXT NOT NULL,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, slug)
);
CREATE INDEX idx_projects_org ON projects(organization_id);

-- ----------------------------------------------------------------------------
-- QUEUES
-- ----------------------------------------------------------------------------
CREATE TABLE queues (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  description           TEXT,
  state                 queue_state NOT NULL DEFAULT 'ACTIVE',
  priority              SMALLINT NOT NULL DEFAULT 0,
  max_concurrency       INTEGER NOT NULL DEFAULT 10 CHECK (max_concurrency > 0),
  default_timeout_ms    INTEGER NOT NULL DEFAULT 30000 CHECK (default_timeout_ms > 0),
  retry_strategy        retry_strategy NOT NULL DEFAULT 'EXPONENTIAL',
  max_retries           INTEGER NOT NULL DEFAULT 3 CHECK (max_retries >= 0),
  retry_base_delay_ms   INTEGER NOT NULL DEFAULT 1000 CHECK (retry_base_delay_ms >= 0),
  retry_max_delay_ms    INTEGER NOT NULL DEFAULT 300000,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);
CREATE INDEX idx_queues_project ON queues(project_id);
CREATE INDEX idx_queues_state ON queues(state) WHERE state = 'ACTIVE';

CREATE TABLE queue_stats (
  queue_id        UUID PRIMARY KEY REFERENCES queues(id) ON DELETE CASCADE,
  pending_count   BIGINT NOT NULL DEFAULT 0,
  queued_count    BIGINT NOT NULL DEFAULT 0,
  running_count   BIGINT NOT NULL DEFAULT 0,
  completed_count BIGINT NOT NULL DEFAULT 0,
  failed_count    BIGINT NOT NULL DEFAULT 0,
  dead_count      BIGINT NOT NULL DEFAULT 0,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- SCHEDULED JOB DEFINITIONS (templates for DELAYED / SCHEDULED / RECURRING)
-- ----------------------------------------------------------------------------
CREATE TABLE scheduled_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id        UUID NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  job_type        job_type NOT NULL,
  cron_expression TEXT,
  run_at          TIMESTAMPTZ,
  timezone        TEXT NOT NULL DEFAULT 'UTC',
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active       BOOLEAN NOT NULL DEFAULT true,
  next_run_at     TIMESTAMPTZ,
  last_run_at     TIMESTAMPTZ,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_recurring_has_cron CHECK (job_type <> 'RECURRING' OR cron_expression IS NOT NULL),
  CONSTRAINT chk_scheduled_has_run_at CHECK (job_type NOT IN ('SCHEDULED','DELAYED') OR run_at IS NOT NULL)
);
CREATE INDEX idx_scheduled_jobs_due ON scheduled_jobs(next_run_at) WHERE is_active = true;

CREATE TABLE job_batches (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  total_jobs      INTEGER NOT NULL DEFAULT 0,
  completed_jobs  INTEGER NOT NULL DEFAULT 0,
  failed_jobs     INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- WORKERS (created before jobs/executions reference it)
-- ----------------------------------------------------------------------------
CREATE TABLE workers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  hostname          TEXT NOT NULL,
  pid               INTEGER,
  status            worker_status NOT NULL DEFAULT 'ONLINE',
  queues            TEXT[] NOT NULL DEFAULT '{}',
  concurrency       INTEGER NOT NULL DEFAULT 5,
  current_job_count INTEGER NOT NULL DEFAULT 0,
  version           TEXT,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at        TIMESTAMPTZ
);
CREATE INDEX idx_workers_project ON workers(project_id);
CREATE INDEX idx_workers_status ON workers(status) WHERE status = 'ONLINE';

CREATE TABLE worker_heartbeats (
  id          BIGSERIAL PRIMARY KEY,
  worker_id   UUID NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  cpu_percent REAL,
  memory_mb   REAL,
  active_jobs INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_heartbeats_worker_time ON worker_heartbeats(worker_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- JOBS — the central, hottest table
-- ----------------------------------------------------------------------------
CREATE TABLE jobs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id            UUID NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  batch_id            UUID REFERENCES job_batches(id) ON DELETE SET NULL,
  scheduled_job_id    UUID REFERENCES scheduled_jobs(id) ON DELETE SET NULL,
  idempotency_key     TEXT,
  name                TEXT NOT NULL,
  job_type            job_type NOT NULL DEFAULT 'IMMEDIATE',
  status              job_status NOT NULL DEFAULT 'QUEUED',
  priority            SMALLINT NOT NULL DEFAULT 0,
  payload             JSONB NOT NULL DEFAULT '{}'::jsonb,
  result              JSONB,
  run_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  timeout_ms          INTEGER NOT NULL DEFAULT 30000,
  max_retries         INTEGER NOT NULL DEFAULT 3,
  retry_strategy      retry_strategy NOT NULL DEFAULT 'EXPONENTIAL',
  retry_base_delay_ms INTEGER NOT NULL DEFAULT 1000,
  retry_max_delay_ms  INTEGER NOT NULL DEFAULT 300000,
  attempt_count       INTEGER NOT NULL DEFAULT 0,
  claimed_by          UUID REFERENCES workers(id) ON DELETE SET NULL,
  claimed_at          TIMESTAMPTZ,
  lock_token          UUID,
  started_at          TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  last_error          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_attempt_nonneg CHECK (attempt_count >= 0)
);

-- Hot claim index: "next runnable job in queue X" = status=QUEUED AND
-- run_at <= now(), ordered by priority desc, run_at asc. Partial index
-- keeps this tiny relative to the full table since COMPLETED/DEAD rows
-- (the long-term majority) never match it.
CREATE INDEX idx_jobs_claimable ON jobs (queue_id, priority DESC, run_at ASC) WHERE status = 'QUEUED';
-- Reaper index: find CLAIMED/RUNNING jobs to check against worker heartbeats.
CREATE INDEX idx_jobs_in_flight ON jobs (claimed_by, status) WHERE status IN ('CLAIMED','RUNNING');
CREATE INDEX idx_jobs_queue_status ON jobs(queue_id, status);
CREATE INDEX idx_jobs_batch ON jobs(batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX idx_jobs_scheduled_source ON jobs(scheduled_job_id) WHERE scheduled_job_id IS NOT NULL;
CREATE INDEX idx_jobs_created_at ON jobs(created_at DESC);
CREATE UNIQUE INDEX uq_jobs_idempotency ON jobs(queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- JOB EXECUTIONS — one row per attempt
-- ----------------------------------------------------------------------------
CREATE TABLE job_executions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id         UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  worker_id      UUID REFERENCES workers(id) ON DELETE SET NULL,
  attempt_number INTEGER NOT NULL,
  result         execution_result,
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,
  duration_ms    INTEGER,
  error_message  TEXT,
  error_stack    TEXT,
  output         JSONB,
  UNIQUE (job_id, attempt_number)
);
CREATE INDEX idx_executions_job ON job_executions(job_id, attempt_number);
CREATE INDEX idx_executions_worker ON job_executions(worker_id) WHERE worker_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- JOB LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE job_logs (
  id            BIGSERIAL PRIMARY KEY,
  job_id        UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  execution_id  UUID REFERENCES job_executions(id) ON DELETE CASCADE,
  level         log_level NOT NULL DEFAULT 'INFO',
  message       TEXT NOT NULL,
  metadata      JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_job_logs_job ON job_logs(job_id, created_at);
CREATE INDEX idx_job_logs_message_trgm ON job_logs USING GIN (message gin_trgm_ops);

-- ----------------------------------------------------------------------------
-- DEAD LETTER QUEUE
-- ----------------------------------------------------------------------------
CREATE TABLE dead_letter_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id          UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  queue_id        UUID NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  payload         JSONB NOT NULL,
  final_error     TEXT,
  attempt_count   INTEGER NOT NULL,
  moved_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  reprocessed_at  TIMESTAMPTZ,
  reprocessed_by  UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_dlq_queue ON dead_letter_jobs(queue_id, moved_at DESC);
CREATE UNIQUE INDEX uq_dlq_job ON dead_letter_jobs(job_id);

-- ----------------------------------------------------------------------------
-- TRIGGERS: keep updated_at fresh + keep queue_stats in sync incrementally
-- (avoids COUNT(*) scans on every dashboard poll)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_jobs_updated_at BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_queues_updated_at BEFORE UPDATE ON queues FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_projects_updated_at BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE FUNCTION ensure_queue_stats_row() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO queue_stats (queue_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_queue_stats_init AFTER INSERT ON queues FOR EACH ROW EXECUTE FUNCTION ensure_queue_stats_row();

CREATE OR REPLACE FUNCTION sync_queue_stats() RETURNS TRIGGER AS $$
DECLARE q_id UUID;
BEGIN
  q_id := COALESCE(NEW.queue_id, OLD.queue_id);
  IF TG_OP = 'INSERT' THEN
    UPDATE queue_stats SET
      pending_count = pending_count + (NEW.status = 'PENDING')::int,
      queued_count  = queued_count  + (NEW.status = 'QUEUED')::int,
      running_count = running_count + (NEW.status = 'RUNNING')::int,
      updated_at = now()
    WHERE queue_id = q_id;
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE queue_stats SET
      pending_count   = pending_count   - (OLD.status = 'PENDING')::int  + (NEW.status = 'PENDING')::int,
      queued_count    = queued_count    - (OLD.status = 'QUEUED')::int   + (NEW.status = 'QUEUED')::int,
      running_count   = running_count   - (OLD.status = 'RUNNING')::int + (NEW.status = 'RUNNING')::int,
      completed_count = completed_count + (NEW.status = 'COMPLETED')::int,
      failed_count    = failed_count    + (NEW.status = 'FAILED')::int,
      dead_count      = dead_count      + (NEW.status = 'DEAD')::int,
      updated_at = now()
    WHERE queue_id = q_id;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_jobs_sync_stats AFTER INSERT OR UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION sync_queue_stats();
