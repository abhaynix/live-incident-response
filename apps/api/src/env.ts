import { z } from 'zod';

const envSchema = z.object({
  API_PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  /** Empty means: generate a random secret at start. Sessions then end on restart. */
  JWT_SECRET: z.union([z.literal(''), z.string().min(32)]).default(''),
  COOKIE_SECURE: z.stringbool().default(false),
  /** Comma-separated bug ids from bugs.ts. Testing only. */
  INJECT_BUGS: z.string().default(''),
});

export type Env = z.infer<typeof envSchema>;
export const loadEnv = (source: NodeJS.ProcessEnv): Env => envSchema.parse(source);
