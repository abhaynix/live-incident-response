import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { createApp } from './app.js';
import { newToken } from './auth.js';
import { parseBugs } from './bugs.js';
import { loadEnv } from './env.js';

const env = loadEnv(process.env);
const log = pino({ level: env.LOG_LEVEL });
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
redis.on('error', (err) => log.error({ err }, 'redis error'));

if (!env.JWT_SECRET) log.warn('JWT_SECRET not set: sessions end when the API restarts');

const bugs = parseBugs(env.INJECT_BUGS);
// Names are not logged, so a blind run stays blind.
if (bugs.size > 0) log.warn('INJECT_BUGS is set: this server is deliberately defective');

const app = createApp({
  bugs,
  db,
  redis,
  log,
  jwtSecret: env.JWT_SECRET || newToken(),
  cookieSecure: env.COOKIE_SECURE,
});
app.server.listen(env.API_PORT, () => log.info({ port: env.API_PORT }, 'api listening'));

function shutdown(signal: string): void {
  log.info({ signal }, 'shutting down');
  app
    .close()
    .then(() => Promise.all([db.$disconnect(), redis.quit()]))
    .then(
      () => process.exit(0),
      (err: unknown) => {
        log.error({ err }, 'shutdown failed');
        process.exit(1);
      },
    );
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
