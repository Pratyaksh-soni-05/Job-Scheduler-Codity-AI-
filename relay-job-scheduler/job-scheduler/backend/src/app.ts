import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { errorHandler } from './middleware/errorHandler';
import authRoutes from './modules/auth/auth.routes';
import dashboardRoutes from './modules/dashboard/dashboard.routes';
import jobsRoutes from './modules/jobs/jobs.routes';
import projectsRoutes from './modules/projects/projects.routes';
import queuesRoutes from './modules/queues/queues.routes';
import workersRoutes from './modules/workers/workers.routes';
import { logger } from './utils/logger';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

  app.use('/api/auth', authRoutes);
  app.use('/api/projects', projectsRoutes);
  app.use('/api/projects/:projectId/queues', queuesRoutes);
  app.use('/api/projects/:projectId/queues/:queueId/jobs', jobsRoutes);
  app.use('/api/projects/:projectId/workers', workersRoutes);
  app.use('/api/projects/:projectId/dashboard', dashboardRoutes);

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));
  app.use(errorHandler);

  return app;
}
