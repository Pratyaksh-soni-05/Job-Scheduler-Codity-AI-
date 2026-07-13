import { Router } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/errorHandler';
import { validate } from '../../middleware/validate';
import { AuthService } from '../auth/auth.service';
import { Errors } from '../../utils/errors';

const router = Router();
router.use(requireAuth);

const createSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(1000).optional(),
});

router.get('/', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, slug, description, created_at FROM projects WHERE organization_id = $1 ORDER BY created_at DESC`,
    [req.user!.organizationId]
  );
  res.json({ data: rows });
}));

router.post('/', validate(createSchema), asyncHandler(async (req, res) => {
  const { name, description } = req.body;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const apiKey = `jsk_${crypto.randomBytes(24).toString('hex')}`;
  const apiKeyHash = await AuthService.hashApiKey(apiKey);

  const { rows } = await pool.query(
    `INSERT INTO projects (organization_id, name, slug, description, api_key_hash, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, slug, description, created_at`,
    [req.user!.organizationId, name, slug, description ?? null, apiKeyHash, req.user!.userId]
  );
  // The raw API key is only ever shown once, at creation time.
  res.status(201).json({ ...rows[0], apiKey });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, slug, description, created_at FROM projects WHERE id = $1 AND organization_id = $2`,
    [req.params.id, req.user!.organizationId]
  );
  if (!rows[0]) throw Errors.notFound('Project');
  res.json(rows[0]);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    `DELETE FROM projects WHERE id = $1 AND organization_id = $2`,
    [req.params.id, req.user!.organizationId]
  );
  if (!rowCount) throw Errors.notFound('Project');
  res.status(204).send();
}));

export default router;
