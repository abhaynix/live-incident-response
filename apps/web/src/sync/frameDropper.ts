import type { IncidentEvent } from '@lir/shared';

/** Demo fault: sits between the socket and the sync engine and discards live frames. */
export function createFrameDropper(
  deliver: (event: IncidentEvent) => void,
  onChange: (pending: number) => void = () => undefined,
) {
  let pending = 0;
  return {
    drop(count: number) {
      pending = count;
      onChange(pending);
    },
    receive(event: IncidentEvent) {
      if (pending === 0) return deliver(event);
      pending -= 1;
      onChange(pending);
    },
  };
}
