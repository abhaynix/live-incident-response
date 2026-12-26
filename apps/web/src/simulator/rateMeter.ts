/** Counts what was added during the last `windowMs`. */
export function createRateMeter(windowMs = 1_000) {
  let samples: { at: number; count: number }[] = [];
  const prune = (now: number) => {
    samples = samples.filter((sample) => now - sample.at < windowMs);
  };
  return {
    add(count: number, now: number) {
      prune(now);
      if (count > 0) samples.push({ at: now, count });
    },
    perSecond(now: number) {
      prune(now);
      return (samples.reduce((total, sample) => total + sample.count, 0) * 1_000) / windowMs;
    },
  };
}

export type RateMeter = ReturnType<typeof createRateMeter>;
