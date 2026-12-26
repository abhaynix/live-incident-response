export const READYZ_TIMEOUT_MS = 2_000;

export type DependencyStatus = 'ok' | string;

export interface ReadinessResult {
  ready: boolean;
  status: 'ready' | 'not_ready';
  checks: {
    postgres: DependencyStatus;
    redis: DependencyStatus;
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function checkDependency(
  probe: () => Promise<unknown>,
  timeoutMs: number,
): Promise<DependencyStatus> {
  try {
    await withTimeout(probe(), timeoutMs);
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'failed';
  }
}

export async function checkReadiness(
  deps: { postgres: () => Promise<unknown>; redis: () => Promise<unknown> },
  timeoutMs = READYZ_TIMEOUT_MS,
): Promise<ReadinessResult> {
  const [postgres, redis] = await Promise.all([
    checkDependency(deps.postgres, timeoutMs),
    checkDependency(deps.redis, timeoutMs),
  ]);
  const ready = postgres === 'ok' && redis === 'ok';
  return {
    ready,
    status: ready ? 'ready' : 'not_ready',
    checks: { postgres, redis },
  };
}
