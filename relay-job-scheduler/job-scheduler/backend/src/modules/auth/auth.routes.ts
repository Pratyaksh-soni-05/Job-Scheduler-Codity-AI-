import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { asyncHandler } from '../../middleware/errorHandler';
import { validate } from '../../middleware/validate';
import { Errors } from '../../utils/errors';
import { AuthService } from './auth.service';

const router = Router();

const registerSchema = z.object({
  organizationName: z.string().min(2).max(100),
  name: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

// Registration creates a brand-new organization + its first user (OWNER).
// Joining an *existing* org is a separate, invite-based flow (out of scope
// for this assignment; noted in DESIGN_DECISIONS.md).
router.post('/register', validate(registerSchema), asyncHandler(async (req, res) => {
  const { organizationName, name, email, password } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) throw Errors.conflict('Email already registered');

    const slug = organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'org';
    const org = await client.query(
      `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id, name, slug`,
      [organizationName, `${slug}-${Date.now().toString(36)}`]
    );
    const passwordHash = await AuthService.hashPassword(password);
    const user = await client.query(
      `INSERT INTO users (organization_id, email, password_hash, name, role)
       VALUES ($1, $2, $3, $4, 'OWNER') RETURNING id, email, name, role`,
      [org.rows[0].id, email, passwordHash, name]
    );
    await client.query('COMMIT');

    const token = AuthService.signToken({ userId: user.rows[0].id, organizationId: org.rows[0].id, role: 'OWNER' });
    res.status(201).json({ token, user: user.rows[0], organization: org.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

router.post('/login', validate(loginSchema), asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.name, u.role, u.password_hash, u.organization_id, o.name as organization_name
     FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.email = $1`,
    [email]
  );
  const user = rows[0];
  if (!user || !(await AuthService.comparePassword(password, user.password_hash))) {
    throw Errors.unauthorized('Invalid email or password');
  }
  const token = AuthService.signToken({ userId: user.id, organizationId: user.organization_id, role: user.role });
  res.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    organization: { id: user.organization_id, name: user.organization_name },
  });
}));

export default router;
