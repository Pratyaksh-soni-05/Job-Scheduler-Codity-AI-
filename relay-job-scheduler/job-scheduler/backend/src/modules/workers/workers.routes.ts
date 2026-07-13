import { Router } from 'express';
import { pool } from '../../db/pool';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { Errors } from '../../utils/errors';

const router = Router({ mergeParams: true });
router.use(requireAuth);

async function assertProjectOwnership(projectId: string, organizationId: string) {
  const { rows } = await pool.query(`SELECT id FROM projects WHERE id = $1 AND organization_id = $2`, [projectId, organizationId]);
  if (!rows[0]) throw Errors.notFound('Project');
}

router.get('/', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rows } = await pool.query(
    `SELECT id, hostname, pid, status, queues, concurrency, current_job_count, version,
            started_at, last_heartbeat_at, stopped_at,
            (last_heartbeat_at > now() - interval '15 seconds') AS is_alive
     FROM workers WHERE project_id = $1 ORDER BY started_at DESC`,
    [req.params.projectId]
  );
  res.json({ data: rows });
}));

router.get('/:workerId', asyncHandler(async (req, res) => {
  await assertProjectOwnership(req.params.projectId, req.user!.organizationId);
  const { rows } = await pool.query(`SELECT * FROM workers WHERE id = $1 AND project_id = $2`, [req.params.workerId, req.params.projectId]);
  if (!rows[0]) throw Errors.notFound('Worker');
  const heartbeats = await pool.query(
    `SELECT cpu_percent, memory_mb, active_jobs, created_at FROM worker_heartbeats
     WHERE worker_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.params.workerId]
  );
  res.json({ ...rows[0], recentHeartbeats: heartbeats.rows.reverse() });
}));

export default router;
