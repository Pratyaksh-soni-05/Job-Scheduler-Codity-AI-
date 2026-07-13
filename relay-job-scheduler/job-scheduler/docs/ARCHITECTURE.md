# Architecture

![Architecture diagram](diagrams/architecture.svg)

## Components

**REST API** (`backend/src/app.ts`, `modules/*`) — stateless Express app.
Handles auth (JWT for the dashboard), multi-tenant project/queue/job CRUD,
and read-heavy dashboard aggregate endpoints. Stateless means it scales
horizontally behind a load balancer with zero session affinity concerns —
all state lives in Postgres.

**Worker process** (`worker/workerProcess.ts`) — a standalone Node process.
Each instance:
1. Registers itself in the `workers` table and sends heartbeats.
2. Polls its project's active queues on an interval, claiming up to
   `concurrency` jobs at a time (a semaphore, not one poll loop per slot).
3. Executes each job through a pluggable handler registry
   (`worker/handlers.ts`), enforcing the job's timeout.
4. Reports success/failure atomically, gated on the `lock_token` it was
   issued at claim time.
5. On SIGTERM/SIGINT, stops claiming new work and waits (bounded by a grace
   period) for in-flight jobs to finish — safe for rolling deploys.

Run as many worker processes as you want, on as many machines as you want,
against the same database — that's the entire horizontal scaling story.
Correctness under concurrency comes from the database, not from anything
coordinated between worker processes (see `docs/DESIGN_DECISIONS.md`).

**Scheduler process** (`worker/schedulerProcess.ts`) — a lightweight
background loop (every 2s) responsible for time-based housekeeping that
doesn't belong on the hot claiming path: promoting `SCHEDULED` jobs to
`QUEUED` once due, firing `RECURRING` cron definitions, and reaping jobs
claimed by workers whose heartbeat has gone stale. Safe to run more than one
instance of for HA — the recurring-job tick uses `FOR UPDATE SKIP LOCKED` so
two scheduler instances racing on the same tick just split the work rather
than double-firing anything.

**Dashboard** (`frontend/`) — React SPA. Polls the aggregate `/dashboard/overview`
endpoint every 5s for the live view; this is intentionally simple polling
rather than WebSockets, since an ops dashboard refreshing every few seconds
is more than adequate and it keeps the whole system's moving parts to
"stateless API + Postgres."

**PostgreSQL** — the single source of truth. See `backend/src/db/schema.sql`
and the ER diagram below.

## Data flow: submitting and executing a job

1. A producer (dashboard or an external service with a project API key)
   `POST`s to `/api/projects/:id/queues/:id/jobs`.
2. The API inserts a row into `jobs` with `status = QUEUED` (or `SCHEDULED`
   if it has a future `run_at`, or a `scheduled_jobs` template row if it's
   `RECURRING`).
3. A worker's poll loop calls `claimJobs`, which — inside a single
   transaction per queue — locks the queue row, computes free concurrency
   slots, and atomically claims up to that many `QUEUED` jobs, flipping them
   to `CLAIMED` and stamping a fresh `lock_token`.
4. The worker starts execution (`status → RUNNING`), runs the job's handler
   with a timeout, and reports the outcome gated on `lock_token`.
5. On success: `COMPLETED`. On failure: either requeued with a jittered
   backoff delay (`status → QUEUED`, future `run_at`) or, once retries are
   exhausted, moved to `DEAD` and copied into `dead_letter_jobs`.

## Entity relationships

![ER diagram](diagrams/er_diagram.svg)

See `backend/src/db/schema.sql` for full column definitions, constraints,
and index rationale (each hot index has an inline comment explaining the
query it exists for).
