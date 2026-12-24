import { md5 } from '@/utils/md5';

/**
 * KLib Reader: values that sync one by one, each with the time it was last
 * changed. Of two devices' copies the one changed last wins, so a font changed
 * on the phone and a theme changed on the PC both arrive on the other one.
 */
export interface StampedValue {
  /**
   * When it was changed (epoch ms). 0: it was already set when this device
   * began to keep times, so it gives way to any value that has one.
   */
  t: number;
  /** Absent once the value is removed; the time still travels. */
  v?: unknown;
}

export type StampedValues = Record<string, StampedValue>;

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, sorted(v)]),
  );
};

/** JSON that is the same for equal values, whatever order their keys are in. */
export const canonicalJson = (value: unknown): string => JSON.stringify(sorted(value)) ?? '';

export const fingerprint = (value: unknown): string => md5(canonicalJson(value));

export const isRemoved = (value: StampedValue): boolean => value.v === undefined;

export interface StampedMerge {
  /** Values the other side has newer. */
  incoming: StampedValues;
  /** Values this side has newer, with the time each now carries. */
  outgoing: StampedValues;
}

/**
 * What each side is missing. A value with the same time on both sides is in
 * step, whatever it reads: a device may not take a value as it is (a theme mode
 * it has no sensor for), and must not send its own version back for that.
 */
export const compareStamped = (
  mine: StampedValues,
  theirs: StampedValues,
  now: number,
): StampedMerge => {
  const incoming: StampedValues = {};
  const outgoing: StampedValues = {};
  for (const [key, value] of Object.entries(theirs)) {
    const own = mine[key];
    // Nothing to remove here.
    if (!own && isRemoved(value)) continue;
    if (!own || value.t > own.t) incoming[key] = value;
  }
  for (const [key, value] of Object.entries(mine)) {
    const other = theirs[key];
    if (other && other.t >= value.t) continue;
    if (!other && isRemoved(value)) continue;
    outgoing[key] = value.t ? value : { ...value, t: now };
  }
  return { incoming, outgoing };
};

/** The time of an edit made now to a value last changed at `last`, on any device's clock. */
export const editTime = (last: number | undefined, now: number): number =>
  Math.max(now, (last ?? 0) + 1);
