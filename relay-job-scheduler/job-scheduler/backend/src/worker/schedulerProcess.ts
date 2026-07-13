import parser from 'cron-parser';
import { pool } from '../db/pool';
import { JobsRepository } from '../modules/jobs/jobs.repository';
import { config } from '../config';
import { logger } from '../utils/logger';

/**
 * The Scheduler is a singleton-ish background process (safe to run more
 * than one instance of, since every write it does is either idempotent or
 * uses row locking) responsible for time-based concerns that don't belong
 * on the hot job-claiming path:
 *
 *   1. Promoting SCHEDULED jobs to QUEUED once their run_at has arrived.
 *   2. Firing RECURRING job definitions whose next_run_at has passed,
 *      inserting a fresh `jobs` row and advancing next_run_at via the cron
 *      expression.
 *   3. Reaping jobs claimed by workers that have gone silent (no heartbeat
 *      within staleWorkerTimeoutMs), so a crashed worker can't hold a job
 *      hostage forever.
 *
 * `SELECT ... FOR UPDATE SKIP LOCKED` on the recurring-job tick means
 * running two scheduler instances for HA is safe: whichever grabs a given
 * due definition first wins that tick, the other skips it.
 */
const TICK_MS = 2000;

async function tick() {
  try {
    const promoted = await JobsRepository.promoteDueScheduledJobs();
    if (promoted > 0) logger.info({ promoted }, 'Promoted scheduled jobs to QUEUED');

    await fireDueRecurringJobs();

    const reaped = await JobsRepository.reapStaleJobs(config.worker.staleWorkerTimeoutMs);
    if (reaped > 0) logger.warn({ reaped }, 'Reaped jobs claimed by stale/dead workers');

    await markStaleWorkersOffline();
  } catch (err) {
    logger.error({ err }, 'Scheduler tick failed');
  }
}

async function fireDueRecurringJobs() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: due } = await client.query(
      `SELECT * FROM scheduled_jobs
       WHERE is_active = true AND job_type = 'RECURRING' AND next_run_at <= now()
       FOR UPDATE SKIP LOCKED LIMIT 50`
    );

    for (const def of due) {
      const queue = await client.query(`SELECT * FROM queues WHERE id = $1`, [def.queue_id]);
      const q = queue.rows[0];
      if (!q) continue;

      await JobsRepository.createJob(client, {
        queueId: def.queue_id, name: def.name, payload: def.payload, runAt: new Date(),
        priority: 0, timeoutMs: q.default_timeout_ms, maxRetries: q.max_retries,
        retryStrategy: q.retry_strategy, retryBaseDelayMs: q.retry_base_delay_ms,
        retryMaxDelayMs: q.retry_max_delay_ms, jobType: 'RECURRING', scheduledJobId: def.id,
      });

      const next = parser.parseExpression(def.cron_expression, { tz: def.timezone }).next().toDate();
      await client.query(`UPDATE scheduled_jobs SET last_run_at = now(), next_run_at = $2 WHERE id = $1`, [def.id, next.toISOString()]);
    }
    await client.query('COMMIT');
    if (due.length > 0) logger.info({ count: due.length }, 'Fired recurring job definitions');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function markStaleWorkersOffline() {
  await pool.query(
    `UPDATE workers SET status = 'OFFLINE', stopped_at = now()
     WHERE status <> 'OFFLINE' AND last_heartbeat_at < now() - ($1 || ' milliseconds')::interval`,
    [config.worker.staleWorkerTimeoutMs * 2]
  );
}

function main() {
  logger.info('Scheduler process started');
  setInterval(tick, TICK_MS);
  tick();
}

if (require.main === module) main();

export { tick };
