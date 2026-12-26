import { pino } from 'pino';
import { z } from 'zod';

const env = z
  .object({ API_URL: z.url(), LOG_LEVEL: z.string().default('info') })
  .parse(process.env);
const log = pino({ level: env.LOG_LEVEL });

/** Phase 1 placeholder: proves the simulator can reach the API. Scenario arrives in Phase 3. */
async function probe(): Promise<void> {
  try {
    const res = await fetch(new URL('/api/health', env.API_URL), {
      signal: AbortSignal.timeout(3_000),
    });
    log.debug({ status: res.status }, 'api probe');
  } catch (err) {
    log.warn({ err }, 'api unreachable');
  }
}

log.info({ apiUrl: env.API_URL }, 'simulator idle');
await probe();
const timer = setInterval(() => void probe(), 10_000);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => clearInterval(timer));
}
