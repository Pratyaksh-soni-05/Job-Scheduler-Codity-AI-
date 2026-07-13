import { Router } from 'express';
import { pool } from '../../db/pool';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { Errors } from '../../utils/errors';
import { getPageParams, paginated } from '../../utils/pagination';

const router = Router({ mergeParams: true });
router.use(requireAuth);

async function assertProjectOwnership(projectId: string, organizationId: string) {
  const { rows } = await pool.query(`SELECT id FROM projects WHERE id = $1 AND organization_id = $2`, [projectId, organizationId]);
  if (!rows[0]) throw Errors.notFound('Project');
}

// Single aggregate call so the dashboard's overview page can render with
// one round trip instead of N+1 fetches across queues/workers/jobs.
router.get('/overview', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const projectId = req.params.projectId;

  const [queueStats, workerStats, throughput, recentFailures] = await Promise.all([
    pool.query(
      `SELECT q.id, q.name, q.state, s.pending_count, s.queued_count, s.running_count,
              s.completed_count, s.failed_count, s.dead_count
       FROM queues q LEFT JOIN queue_stats s ON s.queue_id = q.id WHERE q.project_id = $1`,
      [projectId]
    ),
    pool.query(
      `SELECT count(*) FILTER (WHERE status = 'ONLINE' AND last_heartbeat_at > now() - interval '15 seconds') AS online,
              count(*) AS total
       FROM workers WHERE project_id = $1`,
      [projectId]
    ),
    pool.query(
      `SELECT date_trunc('hour', completed_at) AS bucket,
              count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
              count(*) FILTER (WHERE status IN ('FAILED','DEAD')) AS failed
       FROM jobs j JOIN queues q ON q.id = j.queue_id
       WHERE q.project_id = $1 AND completed_at > now() - interval '24 hours'
       GROUP BY 1 ORDER BY 1`,
      [projectId]
    ),
    pool.query(
      `SELECT j.id, j.name, j.last_error, j.completed_at, q.name AS queue_name
       FROM jobs j JOIN queues q ON q.id = j.queue_id
       WHERE q.project_id = $1 AND j.status IN ('FAILED','DEAD')
       ORDER BY j.completed_at DESC NULLS LAST LIMIT 10`,
      [projectId]
    ),
  ]);

  res.json({
    queues: queueStats.rows,
    workers: workerStats.rows[0],
    throughput: throughput.rows,
    recentFailures: recentFailures.rows,
  });
}));

router.get('/dead-letter', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { limit, offset, page } = getPageParams(req);
  const total = await pool.query(
    `SELECT count(*) FROM dead_letter_jobs d JOIN queues q ON q.id = d.queue_id WHERE q.project_id = $1`,
    [req.params.projectId]
  );
  const { rows } = await pool.query(
    `SELECT d.id, d.job_id, d.final_error, d.attempt_count, d.moved_at, q.name AS queue_name, j.name AS job_name
     FROM dead_letter_jobs d JOIN queues q ON q.id = d.queue_id JOIN jobs j ON j.id = d.job_id
     WHERE q.project_id = $1 ORDER BY d.moved_at DESC LIMIT $2 OFFSET $3`,
    [req.params.projectId, limit, offset]
  );
  res.json(paginated(rows, parseInt(total.rows[0].count, 10), { limit, offset, page }));
}));

export default router;
