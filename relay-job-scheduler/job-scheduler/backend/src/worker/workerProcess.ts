import os from 'os';
import { v4 as uuid } from 'uuid';
import { config } from '../config';
import { pool } from '../db/pool';
import { JobsRepository } from '../modules/jobs/jobs.repository';
import { computeNextDelayMs } from '../services/retryService';
import { logger } from '../utils/logger';
import { resolveHandler } from './handlers';

/**
 * A Worker is a single process that:
 *   1. Registers itself in `workers` and sends periodic heartbeats.
 *   2. Repeatedly polls its assigned queues for claimable jobs, up to
 *      `concurrency` jobs in flight at once (a semaphore, not one poll
 *      loop per slot -- keeps DB round-trips proportional to free slots).
 *   3. Executes each claimed job through the handler registry, enforcing
 *      the job's timeout, and reports COMPLETED/FAILED back atomically.
 *   4. On SIGTERM/SIGINT, stops claiming new work and waits (up to a grace
 *      period) for in-flight jobs to finish before exiting -- so a rolling
 *      deploy doesn't kill jobs mid-execution.
 *
 * Run many instances of this process (locally or across machines) against
 * the same Postgres database to scale out horizontally; correctness comes
 * from the atomic claim query in jobs.repository.ts, not from anything
 * process-local.
 */
class Worker {
  readonly id = uuid();
  private projectId: string;
  private queueIds: string[] = [];
  private inFlight = 0;
  private draining = false;
  private pollTimer?: NodeJS.Timeout;
  private heartbeatTimer?: NodeJS.Timeout;

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  async start() {
    await this.register();
    await this.refreshQueues();
    this.heartbeatTimer = setInterval(() => this.heartbeat().catch((e) => logger.error(e, 'heartbeat failed')), config.worker.heartbeatIntervalMs);
    this.scheduleNextPoll(0);
    logger.info({ workerId: this.id }, 'Worker started');
  }

  private async register() {
    await pool.query(
      `INSERT INTO workers (id, project_id, hostname, pid, status, concurrency, version)
       VALUES ($1,$2,$3,$4,'ONLINE',$5,'1.0.0')`,
      [this.id, this.projectId, os.hostname(), process.pid, config.worker.concurrency]
    );
  }

  private async refreshQueues() {
    const { rows } = await pool.query(`SELECT id, name FROM queues WHERE project_id = $1 AND state = 'ACTIVE'`, [this.projectId]);
    this.queueIds = rows.map((r) => r.id);
    await pool.query(`UPDATE workers SET queues = $2 WHERE id = $1`, [this.id, rows.map((r) => r.name)]);
  }

  private scheduleNextPoll(delayMs: number) {
    if (this.draining) return;
    this.pollTimer = setTimeout(() => this.pollAndDispatch(), delayMs);
  }

  private async pollAndDispatch() {
    try {
      const freeSlots = config.worker.concurrency - this.inFlight;
      if (freeSlots > 0 && this.queueIds.length > 0 && !this.draining) {
        const claimed = await JobsRepository.claimJobs(this.id, this.queueIds, freeSlots);
        for (const job of claimed) {
          this.inFlight += 1;
          this.execute(job).finally(() => {
            this.inFlight -= 1;
          });
        }
      }
    } catch (err) {
      logger.error({ err }, 'Poll/claim cycle failed');
    } finally {
      // Refresh the active-queue list occasionally so newly created/paused
      // queues are picked up without restarting the worker.
      if (Math.random() < 0.05) this.refreshQueues().catch(() => {});
      this.scheduleNextPoll(config.worker.pollIntervalMs);
    }
  }

  private async execute(job: Awaited<ReturnType<typeof JobsRepository.claimJobs>>[number]) {
    const executionId = await JobsRepository.startExecution(job.id, this.id, job.attempt_count, job.lock_token);
    if (!executionId) {
      logger.warn({ jobId: job.id }, 'Lost claim before execution started (likely reaped) -- skipping');
      return;
    }

    const startedAt = Date.now();
    const handler = resolveHandler(job.name);

    try {
      const result = await withTimeout(handler(job.payload), job.timeout_ms, `Job timed out after ${job.timeout_ms}ms`);
      await JobsRepository.completeJob(job.id, job.lock_token, executionId, result, Date.now() - startedAt);
      logger.info({ jobId: job.id, name: job.name, ms: Date.now() - startedAt }, 'Job completed');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const willRetry = job.attempt_count <= job.max_retries;
      const nextDelay = computeNextDelayMs(job.attempt_count, {
        strategy: job.retry_strategy as any,
        baseDelayMs: job.retry_base_delay_ms,
        maxDelayMs: job.retry_max_delay_ms,
      });
      await JobsRepository.failJob(job.id, job.lock_token, executionId, message, Date.now() - startedAt, willRetry, nextDelay);
      logger.warn({ jobId: job.id, name: job.name, willRetry, err: message }, 'Job failed');
    }
  }

  private async heartbeat() {
    const mem = process.memoryUsage();
    await pool.query(`UPDATE workers SET last_heartbeat_at = now(), current_job_count = $2 WHERE id = $1`, [this.id, this.inFlight]);
    await pool.query(
      `INSERT INTO worker_heartbeats (worker_id, active_jobs, memory_mb) VALUES ($1,$2,$3)`,
      [this.id, this.inFlight, Math.round((mem.rss / 1024 / 1024) * 10) / 10]
    );
  }

  /** Graceful shutdown: stop claiming new work, wait for in-flight jobs (bounded), then exit. */
  async shutdown() {
    logger.info({ workerId: this.id }, 'Draining worker...');
    this.draining = true;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    await pool.query(`UPDATE workers SET status = 'DRAINING' WHERE id = $1`, [this.id]);

    const deadline = Date.now() + config.worker.shutdownGraceMs;
    while (this.inFlight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (this.inFlight > 0) {
      logger.warn({ workerId: this.id, inFlight: this.inFlight }, 'Shutdown grace period elapsed with jobs still in flight; they will be reaped and retried');
    }
    await pool.query(`UPDATE workers SET status = 'OFFLINE', stopped_at = now() WHERE id = $1`, [this.id]);
    await pool.end();
    logger.info({ workerId: this.id }, 'Worker stopped');
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

async function main() {
  const projectId = process.env.WORKER_PROJECT_ID;
  if (!projectId) {
    logger.error('WORKER_PROJECT_ID env var is required to start a worker');
    process.exit(1);
  }
  const worker = new Worker(projectId);
  await worker.start();
  process.on('SIGTERM', () => worker.shutdown().then(() => process.exit(0)));
  process.on('SIGINT', () => worker.shutdown().then(() => process.exit(0)));
}

if (require.main === module) main();

export { Worker };
