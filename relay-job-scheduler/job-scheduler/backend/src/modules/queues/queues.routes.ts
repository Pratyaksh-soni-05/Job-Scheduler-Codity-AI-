import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validate } from '../../middleware/validate';
import { Errors } from '../../utils/errors';

const router = Router({ mergeParams: true });
router.use(requireAuth);

// Ensures the referenced project belongs to the caller's org before any
// nested queue operation proceeds -- the single choke point for tenant
// isolation on this resource tree.
async function assertProjectOwnership(projectId: string, organizationId: string) {
  const { rows } = await pool.query(`SELECT id FROM projects WHERE id = $1 AND organization_id = $2`, [projectId, organizationId]);
  if (!rows[0]) throw Errors.notFound('Project');
}

const queueSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(1000).optional(),
  priority: z.number().int().min(-100).max(100).default(0),
  maxConcurrency: z.number().int().min(1).max(1000).default(10),
  defaultTimeoutMs: z.number().int().min(100).default(30000),
  retryStrategy: z.enum(['NONE', 'FIXED', 'LINEAR', 'EXPONENTIAL']).default('EXPONENTIAL'),
  maxRetries: z.number().int().min(0).max(50).default(3),
  retryBaseDelayMs: z.number().int().min(0).default(1000),
  retryMaxDelayMs: z.number().int().min(0).default(300000),
});

router.get('/', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rows } = await pool.query(
    `SELECT q.*, s.pending_count, s.queued_count, s.running_count, s.completed_count, s.failed_count, s.dead_count
     FROM queues q LEFT JOIN queue_stats s ON s.queue_id = q.id
     WHERE q.project_id = $1 ORDER BY q.created_at DESC`,
    [req.params.projectId]
  );
  res.json({ data: rows });
}));

router.post('/', validate(queueSchema), asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const b = req.body;
  const { rows } = await pool.query(
    `INSERT INTO queues (project_id, name, description, priority, max_concurrency, default_timeout_ms,
       retry_strategy, max_retries, retry_base_delay_ms, retry_max_delay_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [req.params.projectId, b.name, b.description ?? null, b.priority, b.maxConcurrency, b.defaultTimeoutMs,
     b.retryStrategy, b.maxRetries, b.retryBaseDelayMs, b.retryMaxDelayMs]
  );
  res.status(201).json(rows[0]);
}));

router.get('/:queueId', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rows } = await pool.query(
    `SELECT q.*, s.pending_count, s.queued_count, s.running_count, s.completed_count, s.failed_count, s.dead_count
     FROM queues q LEFT JOIN queue_stats s ON s.queue_id = q.id WHERE q.id = $1 AND q.project_id = $2`,
    [req.params.queueId, req.params.projectId]
  );
  if (!rows[0]) throw Errors.notFound('Queue');
  res.json(rows[0]);
}));

router.patch('/:queueId', validate(queueSchema.partial()), asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const b = req.body;
  const fields: string[] = [];
  const values: unknown[] = [];
  const map: Record<string, string> = {
    name: 'name', description: 'description', priority: 'priority', maxConcurrency: 'max_concurrency',
    defaultTimeoutMs: 'default_timeout_ms', retryStrategy: 'retry_strategy', maxRetries: 'max_retries',
    retryBaseDelayMs: 'retry_base_delay_ms', retryMaxDelayMs: 'retry_max_delay_ms',
  };
  for (const [key, col] of Object.entries(map)) {
    if (b[key] !== undefined) { values.push(b[key]); fields.push(`${col} = $${values.length}`); }
  }
  if (fields.length === 0) throw Errors.badRequest('No fields to update');
  values.push(req.params.queueId, req.params.projectId);
  const { rows } = await pool.query(
    `UPDATE queues SET ${fields.join(', ')} WHERE id = $${values.length - 1} AND project_id = $${values.length} RETURNING *`,
    values
  );
  if (!rows[0]) throw Errors.notFound('Queue');
  res.json(rows[0]);
}));

router.post('/:queueId/pause', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rows } = await pool.query(
    `UPDATE queues SET state = 'PAUSED' WHERE id = $1 AND project_id = $2 RETURNING *`,
    [req.params.queueId, req.params.projectId]
  );
  if (!rows[0]) throw Errors.notFound('Queue');
  res.json(rows[0]);
}));

router.post('/:queueId/resume', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rows } = await pool.query(
    `UPDATE queues SET state = 'ACTIVE' WHERE id = $1 AND project_id = $2 RETURNING *`,
    [req.params.queueId, req.params.projectId]
  );
  if (!rows[0]) throw Errors.notFound('Queue');
  res.json(rows[0]);
}));

router.delete('/:queueId', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rowCount } = await pool.query(`DELETE FROM queues WHERE id = $1 AND project_id = $2`, [req.params.queueId, req.params.projectId]);
  if (!rowCount) throw Errors.notFound('Queue');
  res.status(204).send();
}));

export { assertProjectOwnership };
export default router;
