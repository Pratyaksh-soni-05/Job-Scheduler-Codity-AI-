# Relay — Distributed Job Scheduler

A production-style distributed job scheduling system: a REST API, a horizontally
scalable worker pool that claims and executes jobs with real concurrency
guarantees, a scheduler for delayed/recurring work, and a dashboard for
watching it all happen live.

Built for the Distributed Job Scheduler assignment. Everything in this repo
runs — the DB schema, the atomic claim query, the retry/backoff/DLQ path,
and the concurrency correctness tests were all verified against a real local
Postgres instance while building this (see [`docs/DESIGN_DECISIONS.md`](docs/DESIGN_DECISIONS.md)
for the one real concurrency bug that testing caught and how it was fixed).

## Why "Relay"

A relay is a chain of workers, each handing off to the next — which is
exactly what this system does with jobs: hand a unit of work to whichever
worker is free, safely, even when many are reaching for the same queue at once.

## What's here

| Piece | Where | What it does |
|---|---|---|
| Database schema | `backend/src/db/schema.sql` | Full Postgres schema: queues, jobs, executions, workers, DLQ, cron definitions, with the indexes the hot paths need |
| REST API | `backend/src/app.ts` + `modules/*` | Auth, projects, queues, job CRUD, dashboard, DLQ endpoints |
| Worker process | `backend/src/worker/workerProcess.ts` | Polls, atomically claims, executes with timeout, reports success/failure, heartbeats, graceful shutdown |
| Scheduler process | `backend/src/worker/schedulerProcess.ts` | Fires recurring/cron jobs, promotes scheduled jobs, reaps jobs from dead workers |
| Dashboard | `frontend/` | React + Vite + Tailwind + Recharts UI: live overview, queue/job management, worker health, dead letter queue |
| Tests | `backend/tests/` | Unit tests for retry backoff math + **real concurrency integration tests** against Postgres |
| Docs | `docs/` | Architecture diagram, ER diagram, design decisions, API reference |

## Quick start

You need Node 18+, npm, and a local PostgreSQL 14+ (or Docker).

### 1. Database

```bash
# Using Docker (recommended):
docker compose up -d postgres

# Or against a local Postgres install:
createdb jobscheduler
psql -d jobscheduler -f backend/src/db/schema.sql
```

### 2. Backend

```bash
cd backend
cp .env.example .env        # edit DATABASE_URL if needed
npm install
npm run build
npm run start                # API on http://localhost:4000
```

In separate terminals, start a worker and the scheduler (get a `projectId`
from the API or dashboard first — see below):

```bash
WORKER_PROJECT_ID=<your-project-id> npm run worker:start
node dist/worker/schedulerProcess.js
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev                  # dashboard on http://localhost:5173
```

Open the dashboard, register an organization, create a project + queue,
then start a worker pointed at that project's id. Submit a job from the
"New job" button using one of the built-in demo handlers (`send-email`,
`generate-report`, `http-webhook`, `flaky-demo` — the last one fails ~50%
of the time on purpose, so you can watch retries and the dead letter queue
in action).

### 4. Run the tests

```bash
cd backend
createdb jobscheduler_test
psql -d jobscheduler_test -f src/db/schema.sql
npm test
```

The concurrency test spins up 20 simulated workers polling the same queue
at once and asserts, against the real database, that no job is ever
claimed twice and that `max_concurrency` is never exceeded — see
`tests/jobsRepository.concurrency.test.ts`.

## Docs

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system diagram and component responsibilities
- [`docs/DESIGN_DECISIONS.md`](docs/DESIGN_DECISIONS.md) — the reasoning (and one real bug fix) behind the schema and concurrency model
- [`docs/API.md`](docs/API.md) — REST API reference
- [`docs/diagrams/er_diagram.svg`](docs/diagrams/er_diagram.svg) — entity relationship diagram
