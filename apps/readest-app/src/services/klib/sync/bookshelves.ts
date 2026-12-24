import type { BookshelfReplicaRow, BookshelfState } from '@/types/bookshelf';
import type { Hlc } from '@/types/replica';
import type { SystemSettings } from '@/types/settings';
import { hlcPack, hlcParse } from '@/libs/crdt';
import { markBookshelvesPublished } from '@/services/bookshelves/journal';
import { applyRemoteBookshelfRows } from '@/services/bookshelves/persistence';
import { mergeBookshelfStates, migrateBookshelfSettings } from '@/services/bookshelves/state';
import { useSettingsStore } from '@/store/settingsStore';
import {
  canReceive,
  canSend,
  isInStep,
  markInStep,
  readDocument,
  writeDocument,
  type SyncPass,
} from './pass';
import { canonicalJson, fingerprint } from './stampedValues';

/**
 * KLib Reader: the library's shelves, their order and the books' own order in
 * them, in one document of the sync folder. Every part of a shelf already
 * carries the time it was changed.
 */
export const BOOKSHELVES_DOCUMENT = 'bookshelves.json';

interface BookshelvesFile {
  schemaVersion: number;
  rows: BookshelfState['rows'];
}

type Rows = BookshelfState['rows'];

const mergeRows = (a: Rows, b: Rows): Rows => mergeBookshelfStates({ rows: a }, { rows: b }).rows;

/** What a built-in shelf reads on a device where nothing was changed. */
const untouchedDefinitions = (defaults: Partial<SystemSettings>): Map<string, string> => {
  const untouched = { ...defaults } as SystemSettings;
  migrateBookshelfSettings(untouched);
  return new Map(
    Object.entries(untouched.bookshelves?.rows ?? {}).map(([id, row]) => [
      id,
      canonicalJson(row.fields_jsonb['definition']?.v),
    ]),
  );
};

/**
 * The built-in shelves as this device first saved them carry no time. One that
 * was changed before shelves kept times gets the earliest there is, the same
 * for the same shelf, so it wins over an untouched one and loses to any edit.
 */
const datedFirstShelves = (rows: Rows, untouched: Map<string, string>): Rows => {
  const dated: Rows = {};
  // A shelf's own order of books names the version of the shelf it belongs to.
  const named = new Set(
    Object.values(rows).map(
      (row) =>
        (row.fields_jsonb['itemOrderMode']?.v as { definitionStamp?: unknown } | undefined)
          ?.definitionStamp,
    ),
  );
  for (const [id, row] of Object.entries(rows)) {
    const definition = row.fields_jsonb['definition'];
    if (!definition || hlcParse(definition.t).physicalMs || named.has(definition.t)) continue;
    const json = canonicalJson(definition.v);
    if (json === untouched.get(id)) continue;
    const t = hlcPack(1, parseInt(fingerprint(definition.v).slice(0, 8), 16), 'klib');
    dated[id] = {
      ...row,
      fields_jsonb: { ...row.fields_jsonb, definition: { ...definition, t, s: 'klib' } },
      updated_at_ts: row.updated_at_ts > t ? row.updated_at_ts : t,
    };
  }
  return dated;
};

const hasTime = (t: Hlc): boolean => hlcParse(t).physicalMs > 0;

/** The shelves as they go into the document: what was changed, and nothing of this device. */
const syncedRows = (rows: Rows): Rows => {
  const synced: Rows = {};
  for (const [id, { localOnly: _localOnly, ...row }] of Object.entries(rows)) {
    const fields = Object.entries(row.fields_jsonb).filter(([, field]) => hasTime(field.t));
    if (!fields.length && !row.deleted_at_ts) continue;
    synced[id] = { ...row, user_id: '', fields_jsonb: Object.fromEntries(fields) };
  }
  return synced;
};

const localRows = (): Rows => useSettingsStore.getState().settings.bookshelves?.rows ?? {};

const changedRows = (rows: Rows, from: Rows): BookshelfReplicaRow[] =>
  Object.entries(rows)
    .filter(([id, row]) => canonicalJson(from[id]) !== canonicalJson(row))
    .map(([, row]) => row);

export const syncBookshelves = async (
  pass: SyncPass & {
    appService: { getDefaultSettings?: () => Partial<SystemSettings> };
  },
): Promise<void> => {
  const { envConfig, appService } = pass;
  const untouched = untouchedDefinitions(appService.getDefaultSettings?.() ?? {});
  const dated = Object.values(datedFirstShelves(localRows(), untouched));
  if (dated.length) await applyRemoteBookshelfRows(envConfig, dated);

  const mine = syncedRows(localRows());
  const state = fingerprint(mine);
  if (isInStep(pass, BOOKSHELVES_DOCUMENT, state)) return;

  const file = await readDocument<BookshelvesFile>(pass, BOOKSHELVES_DOCUMENT);
  const theirs = syncedRows(mergeRows({}, file?.rows ?? {}));
  const incoming = changedRows(syncedRows(mergeRows(mine, theirs)), mine);
  if (incoming.length && canReceive(pass)) await applyRemoteBookshelfRows(envConfig, incoming);

  const own = localRows();
  const merged = syncedRows(mergeRows(own, theirs));
  if (changedRows(merged, theirs).length) {
    if (!canSend(pass)) return;
    markBookshelvesPublished(Object.values(own));
    await writeDocument(pass, BOOKSHELVES_DOCUMENT, { rows: merged });
    return;
  }
  if (canReceive(pass)) markInStep(pass, BOOKSHELVES_DOCUMENT, fingerprint(syncedRows(own)));
};
