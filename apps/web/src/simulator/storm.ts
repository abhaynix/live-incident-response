export const STORM_RATES = [1, 5, 10, 20] as const;
export type StormRate = (typeof STORM_RATES)[number];
export const STORM_CAP = 100;

export interface StormOptions {
  rate: StormRate;
  step: () => Promise<void>;
  onProgress: (sent: number) => void;
  onStop: () => void;
  onError: (err: unknown) => void;
  cap?: number;
}

/** Fires `step` at a fixed rate and stops itself at the cap or on the first failure. */
export function startStorm({ rate, step, onProgress, onStop, onError, cap = STORM_CAP }: StormOptions) {
  let sent = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
    onStop();
  };

  timer = setInterval(() => {
    sent += 1;
    onProgress(sent);
    step().catch((err: unknown) => {
      onError(err);
      stop();
    });
    if (sent >= cap) stop();
  }, 1_000 / rate);

  return { stop };
}
