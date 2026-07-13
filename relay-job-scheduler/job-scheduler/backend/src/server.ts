import { createApp } from './app';
import { config } from './config';
import { pool } from './db/pool';
import { logger } from './utils/logger';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info(`API server listening on port ${config.port} [${config.env}]`);
});

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down API server gracefully`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
