# Design Decisions

This document explains the reasoning behind the non-obvious choices in this
system, and is honest about the tradeoffs and the one real bug that surfaced
while building it.

## Why Postgres, not Redis/SQS/a dedicated queue product

The assignment is a *distributed job scheduler*, which means the interesting
problems are: exactly-once claiming under concurrency, durable state across
worker crashes, and rich querying (which jobs failed, what's the retry
history, how healthy is this queue). Postgres gives all three for free:

- `SELECT ... FOR UPDATE SKIP LOCKED` gives Redis/SQS-grade concurrent
  claiming semantics without a second moving part in the stack.
- A crashed worker just means some rows have a stale `claimed_by` — nothing
  is lost, and the reaper (in `schedulerProcess.ts`) recovers it.
- Every dashboard query in this project (throughput charts, recent
  failures, DLQ browsing) is a normal SQL query instead of a bolt-on
  secondary index the way it would be with a pure message queue.

The tradeoff: a single Postgres instance is a ceiling on write throughput
that a sharded Kafka/SQS setup wouldn't have. That's the right tradeoff for
the scale this assignment targets; `docs/API.md` and the schema comments
call out where a future sharding-by-queue split would attach if it were ever
needed.

## The job-claiming query: how it works, and the bug it started with

This is the one piece of this system where getting it slightly wrong is
invisible until two workers are running at once. The final approach, in
`backend/src/modules/jobs/jobs.repository.ts`:

```
BEGIN;
  SELECT max_concurrency FROM queues WHERE id = $1 FOR UPDATE;      -- lock queue row
  SELECT count(*) FROM jobs WHERE queue_id = $1
    AND status IN ('CLAIMED','RUNNING');                             -- how many already in flight
  -- available = max_concurrency - in_flight, computed in application code
  SELECT id FROM jobs WHERE queue_id = $1 AND status = 'QUEUED'
    ORDER BY priority DESC, run_at ASC
    LIMIT available FOR UPDATE SKIP LOCKED;                          -- claim exactly that many
  UPDATE jobs SET status = 'CLAIMED', ... WHERE id = ANY(ids);
COMMIT;
```

**The bug an earlier version had:** the first version of this query tried to
do it all in one `INSERT ... SELECT` style statement, filtering candidate
rows with a correlated subquery: `WHERE (SELECT count(*) FROM jobs WHERE
queue_id = j.queue_id AND status IN ('CLAIMED','RUNNING')) < q.max_concurrency`.
That looks like it enforces the cap, but it doesn't: every candidate row in
that one query sees the *same* snapshot count (say, 0 in-flight), so if the
query asks for 5 rows against a queue with `max_concurrency = 3`, all 5 pass
the per-row filter independently and all 5 get claimed — the check never
"notices" that earlier rows in its own result already used up the slots.

This was caught by `tests/jobsRepository.concurrency.test.ts`, which seeds a
queue with `max_concurrency = 3`, fires concurrent claim bursts from 10
simulated workers, and asserts the DB never has more than 3 `CLAIMED` rows.
The test failed against the original query (it let 5+ through), which is
exactly why that test exists as an integration test against a real database
rather than a unit test with a mock — a mock would have "confirmed" the
buggy query was correct, since the bug is specifically about how Postgres's
snapshot visibility interacts with concurrent transactions.

The fix — compute `available` once, then use it as a `LIMIT` — works because
a `LIMIT` bounds the *whole result set* at once; it can't be fooled the way
a per-row filter can.

**Why the queue-row lock is a plain (blocking) `FOR UPDATE` and not
`SKIP LOCKED`:** the transaction it protects is two fast reads and one
update — a few milliseconds. Blocking briefly there lets concurrent workers
converge quickly. `SKIP LOCKED` is used instead on the *candidate job rows*,
where a worker skipping a locked row and moving on (rather than waiting) is
exactly the desired behavior — no worker should ever wait on a job another
worker is about to take.

## State machine

```
PENDING → SCHEDULED → QUEUED → CLAIMED → RUNNING → COMPLETED
                          ↑         ↓         ↓
                          └── (retry, backoff) ── FAILED → DEAD (→ dead_letter_jobs)
                   (any pre-CLAIMED state) → CANCELLED
```

`lock_token` (a fresh UUID assigned on every claim) is what makes completion
and failure reporting safe against a worker that was reaped mid-execution: if
a worker's heartbeat lapses, the scheduler resets the job to `QUEUED` and
clears `lock_token`. If the original (zombie) worker later tries to report a
result, its `UPDATE ... WHERE lock_token = $2` matches zero rows and the
report is silently discarded — a slow worker can never overwrite a job that
has already been reclaimed and possibly re-completed by someone else.

## Retry strategy: full jitter, not naive exponential backoff

`services/retryService.ts` implements AWS-style *full jitter*:
`delay = random(0, min(maxDelay, base * growthFactor))`, applied even to
`FIXED` and `LINEAR` strategies. Naive exponential backoff without jitter
causes every failed job from the same incident (e.g. a downstream outage) to
retry in near-lockstep, creating a thundering herd exactly when the
downstream system is least able to handle it. Jitter spreads retries out.

## Why `job_executions` is a separate table from `jobs`

`jobs` is the hottest table in the system — it's what the claim query scans
every poll cycle. Keeping one row per job (not growing per retry) keeps that
table narrow and its partial index (`idx_jobs_claimable`) small relative to
the total history. Full attempt-by-attempt history (start/end time, error,
output) lives in `job_executions`, one row per attempt, which is only ever
queried when someone opens a specific job's detail view — a cold path that
can afford to be a wider table.

## Why the dead letter queue is its own table, not a `status` value

A job could be marked `DEAD` in place, but a separate `dead_letter_jobs`
table means the DLQ browsing/reprocessing UI never has to scan the jobs
table (and its indexes tuned for the hot claiming path) to find the — over
any real time horizon — small number of permanently failed jobs.

## What's intentionally out of scope

- **Sharding/partitioning `jobs` by queue or time** — noted in schema
  comments as the natural next step if a single Postgres instance becomes
  the bottleneck; not needed at this assignment's scale.
- **Exactly-once *execution* semantics** — this system guarantees
  exactly-once *claiming* (no two workers run the same attempt) but a
  handler that has a side effect (e.g. sends an email) and then crashes
  before reporting success will be retried, which could double-send. This
  is standard for job schedulers (Sidekiq, BullMQ, Celery all have the same
  property) and the fix is for handlers to be idempotent
  (`idempotencyKey` is exposed on job creation for exactly this reason),
  not for the scheduler to attempt distributed transactions across
  arbitrary handler side effects.
- **Cursor-based pagination** — list endpoints use offset pagination for
  simplicity; noted as a follow-up for very deep pagination (millions of
  rows) where offset scans get expensive.
