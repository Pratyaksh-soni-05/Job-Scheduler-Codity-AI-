import { Router } from 'express';
import { z } from 'zod';
import parser from 'cron-parser';
import { pool } from '../../db/pool';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validate } from '../../middleware/validate';
import { Errors } from '../../utils/errors';
import { getPageParams, paginated } from '../../utils/pagination';
import { JobsRepository } from './jobs.repository';

const router = Router({ mergeParams: true });
router.use(requireAuth);

async function loadQueue(queueId: string, organizationId: string) {
  const { rows } = await pool.query(
    `SELECT q.* FROM queues q JOIN projects p ON p.id = q.project_id
     WHERE q.id = $1 AND p.organization_id = $2`,
    [queueId, organizationId]
  );
  if (!rows[0]) throw Errors.notFound('Queue');
  return rows[0];
}

const createJobSchema = z.object({
  name: z.string().min(1).max(200),
  jobType: z.enum(['IMMEDIATE', 'DELAYED', 'SCHEDULED', 'RECURRING', 'BATCH']).default('IMMEDIATE'),
  payload: z.record(z.any()).default({}),
  priority: z.number().int().min(-100).max(100).default(0),
  delaySeconds: z.number().int().min(0).optional(),        // for DELAYED
  runAt: z.string().datetime().optional(),                 // for SCHEDULED
  cronExpression: z.string().optional(),                   // for RECURRING
  timezone: z.string().default('UTC'),
  idempotencyKey: z.string().max(200).optional(),
  timeoutMs: z.number().int().min(100).optional(),
  maxRetries: z.number().int().min(0).max(50).optional(),
  retryStrategy: z.enum(['NONE', 'FIXED', 'LINEAR', 'EXPONENTIAL']).optional(),
  batch: z.array(z.record(z.any())).optional(),             // for BATCH: array of payloads
});

router.post('/', validate(createJobSchema), asyncHandler(async (req, res) => {
  const queue = await loadQueue(req.params.queueId, req.user!.organizationId);
  const b = req.body;
  const timeoutMs = b.timeoutMs ?? queue.default_timeout_ms;
  const maxRetries = b.maxRetries ?? queue.max_retries;
  const retryStrategy = b.retryStrategy ?? queue.retry_strategy;

  const baseParams = {
    queueId: queue.id, timeoutMs, maxRetries, retryStrategy,
    retryBaseDelayMs: queue.retry_base_delay_ms, retryMaxDelayMs: queue.retry_max_delay_ms,
  };

  if (b.jobType === 'BATCH') {
    if (!b.batch?.length) throw Errors.badRequest('BATCH jobs require a non-empty "batch" array of payloads');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const batchRow = await client.query(
        `INSERT INTO job_batches (project_id, name, total_jobs) VALUES ($1,$2,$3) RETURNING id`,
        [req.params.projectId, b.name, b.batch.length]
      );
      const created = [];
      for (const payload of b.batch) {
        const job = await JobsRepository.createJob(client, {
          ...baseParams, name: b.name, payload, runAt: new Date(), priority: b.priority,
          jobType: 'BATCH', batchId: batchRow.rows[0].id,
        });
        if (job) created.push(job);
      }
      await client.query('COMMIT');
      res.status(201).json({ batchId: batchRow.rows[0].id, jobCount: created.length, jobs: created });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return;
  }

  if (b.jobType === 'RECURRING') {
    if (!b.cronExpression) throw Errors.badRequest('RECURRING jobs require cronExpression');
    let next: Date;
    try {
      next = parser.parseExpression(b.cronExpression, { tz: b.timezone }).next().toDate();
    } catch {
      throw Errors.badRequest('Invalid cron expression');
    }
    const { rows } = await pool.query(
      `INSERT INTO scheduled_jobs (queue_id, name, job_type, cron_expression, timezone, payload, next_run_at)
       VALUES ($1,$2,'RECURRING',$3,$4,$5,$6) RETURNING *`,
      [queue.id, b.name, b.cronExpression, b.timezone, JSON.stringify(b.payload), next.toISOString()]
    );
    return res.status(201).json({ scheduledJob: rows[0] });
  }

  let runAt = new Date();
  if (b.jobType === 'DELAYED') runAt = new Date(Date.now() + (b.delaySeconds ?? 0) * 1000);
  if (b.jobType === 'SCHEDULED') {
    if (!b.runAt) throw Errors.badRequest('SCHEDULED jobs require runAt (ISO datetime)');
    runAt = new Date(b.runAt);
  }

  const job = await JobsRepository.createJob(pool, {
    ...baseParams, name: b.name, payload: b.payload, runAt, priority: b.priority,
    jobType: b.jobType, idempotencyKey: b.idempotencyKey,
  });
  if (!job) throw Errors.conflict('A job with this idempotencyKey already exists on this queue');
  res.status(201).json(job);
}));

const listQuerySchema = z.object({
  status: z.string().optional(),
  jobType: z.string().optional(),
  search: z.string().optional(),
  page: z.string().optional(),
  limit: z.string().optional(),
});

router.get('/', validate(listQuerySchema, 'query'), asyncHandler(async (req, res) => {
  await loadQueue(req.params.queueId, req.user!.organizationId);
  const { limit, offset, page } = getPageParams(req);
  const conditions = ['queue_id = $1'];
  const values: unknown[] = [req.params.queueId];

  if (req.query.status) { values.push(req.query.status); conditions.push(`status = $${values.length}`); }
  if (req.query.jobType) { values.push(req.query.jobType); conditions.push(`job_type = $${values.length}`); }
  if (req.query.search) { values.push(`%${req.query.search}%`); conditions.push(`name ILIKE $${values.length}`); }

  const where = conditions.join(' AND ');
  const total = await pool.query(`SELECT count(*) FROM jobs WHERE ${where}`, values);
  values.push(limit, offset);
  const { rows } = await pool.query(
    `SELECT id, name, job_type, status, priority, attempt_count, max_retries, run_at,
            claimed_by, started_at, completed_at, last_error, created_at
     FROM jobs WHERE ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );
  res.json(paginated(rows, parseInt(total.rows[0].count, 10), { limit, offset, page }));
}));

router.get('/:jobId', asyncHandler(async (req, res) => {
  await loadQueue(req.params.queueId, req.user!.organizationId);
  const { rows } = await pool.query(`SELECT * FROM jobs WHERE id = $1 AND queue_id = $2`, [req.params.jobId, req.params.queueId]);
  if (!rows[0]) throw Errors.notFound('Job');
  const executions = await pool.query(
    `SELECT id, worker_id, attempt_number, result, started_at, finished_at, duration_ms, error_message
     FROM job_executions WHERE job_id = $1 ORDER BY attempt_number ASC`,
    [req.params.jobId]
  );
  res.json({ ...rows[0], executions: executions.rows });
}));

router.get('/:jobId/logs', asyncHandler(async (req, res) => {
  await loadQueue(req.params.queueId, req.user!.organizationId);
  const { limit, offset, page } = getPageParams(req, 50, 200);
  const total = await pool.query(`SELECT count(*) FROM job_logs WHERE job_id = $1`, [req.params.jobId]);
  const { rows } = await pool.query(
    `SELECT id, level, message, metadata, created_at FROM job_logs WHERE job_id = $1 ORDER BY created_at ASC LIMIT $2 OFFSET $3`,
    [req.params.jobId, limit, offset]
  );
  res.json(paginated(rows, parseInt(total.rows[0].count, 10), { limit, offset, page }));
}));

router.post('/:jobId/cancel', asyncHandler(async (req, res) => {
  await loadQueue(req.params.queueId, req.user!.organizationId);
  const { rows } = await pool.query(
    `UPDATE jobs SET status = 'CANCELLED', completed_at = now()
     WHERE id = $1 AND queue_id = $2 AND status IN ('PENDING','SCHEDULED','QUEUED') RETURNING *`,
    [req.params.jobId, req.params.queueId]
  );
  if (!rows[0]) throw Errors.badRequest('Job cannot be cancelled in its current state');
  res.json(rows[0]);
}));

// Manually retry a single failed/dead job right now, resetting its attempt counter.
router.post('/:jobId/retry', asyncHandler(async (req, res) => {
  await loadQueue(req.params.queueId, req.user!.organizationId);
  const { rows } = await pool.query(
    `UPDATE jobs SET status = 'QUEUED', run_at = now(), attempt_count = 0, last_error = NULL
     WHERE id = $1 AND queue_id = $2 AND status IN ('FAILED','DEAD','CANCELLED') RETURNING *`,
    [req.params.jobId, req.params.queueId]
  );
  if (!rows[0]) throw Errors.badRequest('Job is not in a retryable state');
  await pool.query(`DELETE FROM dead_letter_jobs WHERE job_id = $1`, [req.params.jobId]);
  res.json(rows[0]);
}));

export default router;
