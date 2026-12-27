/**
 * Deliberate product bugs for checking that the oracle suite catches real defects.
 * All are off unless INJECT_BUGS names them. The suite in ../oracle never reads this file.
 */
export const BUG_IDS = [
  'duplicate-join',
  'double-ack',
  'stale-write',
  'replay-skips-event',
  'close-keeps-sockets',
  'cross-incident-ack',
] as const;

export type BugId = (typeof BUG_IDS)[number];

export function parseBugs(value: string): ReadonlySet<BugId> {
  const names = value.split(',').map((name) => name.trim()).filter(Boolean);
  for (const name of names) {
    if (!(BUG_IDS as readonly string[]).includes(name)) throw new Error(`Unknown bug: ${name}`);
  }
  return new Set(names as BugId[]);
}
