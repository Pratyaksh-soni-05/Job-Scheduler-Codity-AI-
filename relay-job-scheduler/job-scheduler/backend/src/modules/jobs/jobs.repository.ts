import { PoolClient } from 'pg';
import { v4 as uuid } from 'uuid';
import { pool, withTransaction } from '../../db/pool';
import { computeNextDelayMs } from '../../services/retryService';

export interface ClaimedJob {
  id: string;
  queue_id: string;
  name: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  max_retries: number;
  retry_strategy: string;
  retry_base_delay_ms: number;
  retry_max_delay_ms: number;
  timeout_ms: number;
  lock_token: string;
}

export const JobsRepository = {
  /**
   * Atomically claims up to `limit` runnable jobs across `queueIds` for `workerId`.
   *
   * This iterates queues one at a time, each in its own short transaction,
   * for a specific reason: max_concurrency has to be enforced as "count
   * currently in flight, then claim only that many more", and that count
   * must be computed *once* and then used as a hard LIMIT on the claiming
   * SELECT -- not re-checked per candidate row. An earlier version of this
   * function used a single set-based query with a correlated per-row
   * subquery ("count(...) < max_concurrency") as a WHERE filter; that looks
   * reasonable but is wrong, because every candidate row in the same query
   * sees the *same* snapshot count (e.g. 0 in flight) and independently
   * passes the filter, so a query asking for 5 rows against a queue with
   * max_concurrency=3 would happily return all 5 -- the filter never
   * "notices" that earlier rows in its own result set already used up the
   * slots. This exact bug was caught by the concurrency test in
   * tests/jobsRepository.concurrency.test.ts before it reached production.
   *
   * The fix: compute `available = max_concurrency - in_flight` as a single
   * number first, then use it as an actual LIMIT on the claiming query --
   * a LIMIT can't be "fooled" the way a per-row filter can, because it
   * bounds the whole result set, not each row independently.
   *
   * Concurrency safety across workers comes from locking at two levels:
   *   - the queue row is locked with a plain (blocking) `FOR UPDATE` while
   *     available slots are computed -- this transaction is just two fast
   *     reads and one update, so a brief wait here is cheap and lets
   *     concurrent claimers converge quickly instead of an SKIP-LOCKED
   *     approach silently losing whole polling rounds under contention;
   *   - the candidate job rows are locked with `FOR UPDATE SKIP LOCKED`,
   *     so two workers can never walk away with the same job even when
   *     both computed a nonzero slot count moments apart.
   */
  async claimJobs(workerId: string, queueIds: string[], limit: number): Promise<ClaimedJob[]> {
    if (queueIds.length === 0 || limit <= 0) return [];

    const claimed: ClaimedJob[] = [];
    for (const queueId of queueIds) {
      if (claimed.length >= limit) break;
      const rows = await this.claimFromQueue(queueId, workerId, limit - claimed.length);
      claimed.push(...rows);
    }
    return claimed;
  },

  async claimFromQueue(queueId: string, workerId: string, limit: number): Promise<ClaimedJob[]> {
    return withTransaction(async (client) => {
      const q = await client.query(
        `SELECT max_concurrency FROM queues WHERE id = $1 AND state = 'ACTIVE' FOR UPDATE`,
        [queueId]
      );
      if (q.rows.length === 0) return []; // paused or missing

      const inFlight = await client.query(
        `SELECT count(*)::int AS n FROM jobs WHERE queue_id = $1 AND status IN ('CLAIMED', 'RUNNING')`,
        [queueId]
      );
      const availableSlots = q.rows[0].max_concurrency - inFlight.rows[0].n;
      const take = Math.min(limit, availableSlots);
      if (take <= 0) return [];

      const { rows } = await client.query(
        `
        WITH runnable AS (
          SELECT id FROM jobs
          WHERE queue_id = $1 AND status = 'QUEUED' AND run_at <= now()
          ORDER BY priority DESC, run_at ASC
          LIMIT $2
          FOR UPDATE SKIP LOCKED
        )
        UPDATE jobs
        SET status = 'CLAIMED', claimed_by = $3, claimed_at = now(),
            lock_token = gen_random_uuid(), attempt_count = attempt_count + 1
        FROM runnable
        WHERE jobs.id = runnable.id
        RETURNING jobs.id, jobs.queue_id, jobs.name, jobs.payload, jobs.attempt_count,
                  jobs.max_retries, jobs.retry_strategy, jobs.retry_base_delay_ms,
                  jobs.retry_max_delay_ms, jobs.timeout_ms, jobs.lock_token;
        `,
        [queueId, take, workerId]
      );
      return rows;
    });
  },

  /** Marks a claimed job RUNNING and records the execution attempt row. */
  async startExecution(jobId: string, workerId: string, attemptNumber: number, lockToken: string) {
    return withTransaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE jobs SET status = 'RUNNING', started_at = now()
         WHERE id = $1 AND lock_token = $2 AND status = 'CLAIMED'
         RETURNING id`,
        [jobId, lockToken]
      );
      if (rows.length === 0) return null; // lost the lock (reaped as stale) -- do not proceed

      const exec = await client.query(
        `INSERT INTO job_executions (job_id, worker_id, attempt_number, result, started_at)
         VALUES ($1, $2, $3, NULL, now()) RETURNING id`,
        [jobId, workerId, attemptNumber]
      );
      return exec.rows[0].id as string;
    });
  },

  /** Marks a job COMPLETED and closes out its execution row. Idempotent on lock_token. */
  async completeJob(jobId: string, lockToken: string, executionId: string, result: unknown, durationMs: number) {
    return withTransaction(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE jobs SET status = 'COMPLETED', completed_at = now(), result = $3
         WHERE id = $1 AND lock_token = $2 AND status = 'RUNNING'`,
        [jobId, lockToken, result ? JSON.stringify(result) : null]
      );
      if (rowCount === 0) return false;
      await client.query(
        `UPDATE job_executions SET result = 'SUCCESS', finished_at = now(),
           duration_ms = $2, output = $3 WHERE id = $1`,
        [executionId, durationMs, result ? JSON.stringify(result) : null]
      );
      await client.query(
        `INSERT INTO job_logs (job_id, execution_id, level, message) VALUES ($1, $2, 'INFO', $3)`,
        [jobId, executionId, `Completed successfully in ${durationMs}ms`]
      );
      return true;
    });
  },

  /**
   * Handles a failed attempt: either schedules a retry (back to QUEUED with
   * a future run_at) or, once retries are exhausted, moves the job to the
   * dead letter queue. Both paths close out the execution row for the audit
   * trail. All-or-nothing in a single transaction.
   */
  async failJob(
    jobId: string,
    lockToken: string,
    executionId: string,
    error: string,
    durationMs: number,
    willRetry: boolean,
    nextDelayMs: number
  ) {
    return withTransaction(async (client) => {
      await client.query(
        `UPDATE job_executions SET result = 'FAILURE', finished_at = now(),
           duration_ms = $2, error_message = $3 WHERE id = $1`,
        [executionId, durationMs, error]
      );

      if (willRetry) {
        const { rowCount } = await client.query(
          `UPDATE jobs SET status = 'QUEUED', run_at = now() + ($3 || ' milliseconds')::interval,
             claimed_by = NULL, claimed_at = NULL, lock_token = NULL, last_error = $2
           WHERE id = $1 AND lock_token = $4 AND status = 'RUNNING'`,
          [jobId, error, nextDelayMs, lockToken]
        );
        await client.query(
          `INSERT INTO job_logs (job_id, execution_id, level, message) VALUES ($1, $2, 'WARN', $3)`,
          [jobId, executionId, `Attempt failed (${error}); retrying in ~${nextDelayMs}ms`]
        );
        return { moved: rowCount! > 0, dead: false };
      }

      const { rows } = await client.query(
        `UPDATE jobs SET status = 'DEAD', completed_at = now(), last_error = $2
         WHERE id = $1 AND lock_token = $3 AND status = 'RUNNING'
         RETURNING id, queue_id, payload, attempt_count`,
        [jobId, error, lockToken]
      );
      if (rows.length === 0) return { moved: false, dead: false };

      const job = rows[0];
      await client.query(
        `INSERT INTO dead_letter_jobs (job_id, queue_id, payload, final_error, attempt_count)
         VALUES ($1, $2, $3, $4, $5)`,
        [job.id, job.queue_id, job.payload, error, job.attempt_count]
      );
      await client.query(
        `INSERT INTO job_logs (job_id, execution_id, level, message) VALUES ($1, $2, 'ERROR', $3)`,
        [jobId, executionId, `Retries exhausted after ${job.attempt_count} attempts; moved to dead letter queue`]
      );
      return { moved: true, dead: true };
    });
  },

  /**
   * Reaper: finds jobs claimed/running under a worker whose heartbeat has
   * gone stale (crashed / network-partitioned worker) and requeues them.
   * This is what makes worker crashes non-fatal to job durability.
   */
  async reapStaleJobs(staleBeforeMs: number): Promise<number> {
    const { rowCount } = await pool.query(
      `
      UPDATE jobs SET status = 'QUEUED', claimed_by = NULL, claimed_at = NULL,
             lock_token = NULL, last_error = 'Reaped: worker heartbeat timed out'
      WHERE status IN ('CLAIMED', 'RUNNING')
        AND claimed_by IN (
          SELECT id FROM workers
          WHERE last_heartbeat_at < now() - ($1 || ' milliseconds')::interval
        )
      `,
      [staleBeforeMs]
    );
    return rowCount ?? 0;
  },

  async createJob(client: PoolClient | typeof pool, params: {
    queueId: string; name: string; payload: unknown; runAt: Date; priority: number;
    timeoutMs: number; maxRetries: number; retryStrategy: string; retryBaseDelayMs: number;
    retryMaxDelayMs: number; jobType: string; idempotencyKey?: string; batchId?: string; scheduledJobId?: string;
  }) {
    const status = params.runAt.getTime() > Date.now() ? 'SCHEDULED' : 'QUEUED';
    const { rows } = await client.query(
      `INSERT INTO jobs (queue_id, name, job_type, status, priority, payload, run_at, timeout_ms,
         max_retries, retry_strategy, retry_base_delay_ms, retry_max_delay_ms,
         idempotency_key, batch_id, scheduled_job_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING *`,
      [params.queueId, params.name, params.jobType, status, params.priority, JSON.stringify(params.payload ?? {}),
       params.runAt.toISOString(), params.timeoutMs, params.maxRetries, params.retryStrategy,
       params.retryBaseDelayMs, params.retryMaxDelayMs, params.idempotencyKey ?? null,
       params.batchId ?? null, params.scheduledJobId ?? null]
    );
    return rows[0] ?? null;
  },

  /** Flips SCHEDULED jobs whose time has arrived over to QUEUED. Called by the scheduler tick. */
  async promoteDueScheduledJobs(): Promise<number> {
    const { rowCount } = await pool.query(
      `UPDATE jobs SET status = 'QUEUED' WHERE status = 'SCHEDULED' AND run_at <= now()`
    );
    return rowCount ?? 0;
  },
};

export { computeNextDelayMs, uuid };
