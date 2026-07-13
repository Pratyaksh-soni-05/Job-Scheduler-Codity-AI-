import dotenv from 'dotenv';
dotenv.config();

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '4000', 10),
  jwtSecret: required('JWT_SECRET', 'dev-secret-change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  db: {
    connectionString: required(
      'DATABASE_URL',
      'postgres://postgres:postgres@localhost:5432/jobscheduler'
    ),
    poolMax: parseInt(process.env.DB_POOL_MAX ?? '20', 10),
  },
  worker: {
    id: process.env.WORKER_ID,
    pollIntervalMs: parseInt(process.env.WORKER_POLL_INTERVAL_MS ?? '500', 10),
    heartbeatIntervalMs: parseInt(process.env.WORKER_HEARTBEAT_INTERVAL_MS ?? '5000', 10),
    concurrency: parseInt(process.env.WORKER_CONCURRENCY ?? '5', 10),
    staleWorkerTimeoutMs: parseInt(process.env.STALE_WORKER_TIMEOUT_MS ?? '15000', 10),
    shutdownGraceMs: parseInt(process.env.WORKER_SHUTDOWN_GRACE_MS ?? '10000', 10),
  },
};
