import express from 'express';
import helmet from 'helmet';
import { Redis } from 'ioredis';
import pg from 'pg';
import { pino } from 'pino';
import { env } from './env.js';

const log = pino({ level: env.LOG_LEVEL });
const db = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 2_000 });
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });

db.on('error', (err) => log.error({ err }, 'postgres pool error'));
redis.on('error', (err) => log.error({ err }, 'redis error'));

const app = express();
app.disable('x-powered-by');
app.use(helmet());

app.get('/api/health', (_req, res) => {
  Promise.all([db.query('SELECT 1'), redis.ping()]).then(
    () => res.json({ status: 'ok' }),
    (err: unknown) => {
      log.error({ err }, 'health check failed');
      res.status(503).json({ status: 'degraded' });
    },
  );
});

const server = app.listen(env.API_PORT, () => log.info({ port: env.API_PORT }, 'api listening'));

function shutdown(signal: string): void {
  log.info({ signal }, 'shutting down');
  server.close(() => {
    Promise.all([db.end(), redis.quit()]).then(
      () => process.exit(0),
      (err: unknown) => {
        log.error({ err }, 'shutdown failed');
        process.exit(1);
      },
    );
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
