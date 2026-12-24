import { compareStamped, fingerprint, type StampedValues } from './stampedValues';
import {
  canReceive,
  canSend,
  isInStep,
  markInStep,
  readDocument,
  writeDocument,
  type SyncPass,
} from './pass';

interface StampedFile {
  schemaVersion: number;
  values: StampedValues;
  updatedAt: number;
}

/** This device's side of a document of {@link StampedValues}. */
export interface StampedSide {
  read(): Promise<StampedValues>;
  /** Whether this device takes the value; one it leaves stays in the document. */
  takes?(key: string): boolean;
  /** Puts the other devices' newer values in place, with their times. */
  apply(newer: StampedValues): Promise<void>;
  /** Keeps the times given to values that had none, now that they were sent. */
  setTimes(sent: StampedValues): Promise<void>;
}

const isStamped = (value: unknown): boolean =>
  !!value && typeof value === 'object' && Number.isFinite((value as { t?: unknown }).t);

const parseValues = (file: StampedFile | null): StampedValues =>
  file?.values && typeof file.values === 'object'
    ? Object.fromEntries(Object.entries(file.values).filter(([, value]) => isStamped(value)))
    : {};

/** Brings a document of stamped values and this device's side of it in step. */
export const syncStampedDocument = async (
  pass: SyncPass,
  name: string,
  side: StampedSide,
  now = Date.now(),
): Promise<void> => {
  const mine = await side.read();
  const state = fingerprint(mine);
  if (isInStep(pass, name, state)) return;

  const theirs = parseValues(await readDocument<StampedFile>(pass, name));
  const { incoming, outgoing } = compareStamped(mine, theirs, now);
  const takes = Object.fromEntries(
    Object.entries(incoming).filter(([key]) => side.takes?.(key) ?? true),
  );
  const hasIncoming = Object.keys(takes).length > 0;
  const hasOutgoing = Object.keys(outgoing).length > 0;

  if (hasIncoming && canReceive(pass)) await side.apply(takes);
  if (hasOutgoing && canSend(pass)) {
    await writeDocument(pass, name, { values: { ...theirs, ...outgoing }, updatedAt: now });
    await side.setTimes(outgoing);
    return;
  }
  if (hasOutgoing || (hasIncoming && !canReceive(pass))) return;
  markInStep(pass, name, hasIncoming ? fingerprint(await side.read()) : state);
};
