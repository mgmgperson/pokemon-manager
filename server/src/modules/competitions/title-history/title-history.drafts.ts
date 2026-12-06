import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { readTitleState } from './title-history.repository';
import { withTitleConnection } from './title-history.service';
import { titleImportSchema, TitleHistoryError } from './title-history.validation';
import { reignYears } from './title-history.years';
import { mergeTourReignDrafts, readTourReignDrafts } from '../tours/tour-reign-draft.repository';

const savedSchema = z.strictObject({
  revision: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
  history: titleImportSchema,
});
export type SavedTitleDraft = z.infer<typeof savedSchema>;
const missing = (error: unknown): boolean =>
  !!error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT';

async function draftPath(database: sqlite3.Database, saveKey: string): Promise<string> {
  const file = (
    await queryAll<{ name: string; file: string }>(database, 'PRAGMA database_list')
  ).find((entry) => entry.name === 'main')?.file;
  if (!file) throw new TitleHistoryError(409, 'A file-backed save is required');
  return join(dirname(file), 'title-history-drafts', `${saveKey}.json`);
}

async function readStoredTitleDraft(
  database: sqlite3.Database,
  saveKey: string,
): Promise<SavedTitleDraft | null> {
  const file = await draftPath(database, saveKey);
  try {
    if ((await stat(file)).size > 2_000_000)
      throw new TitleHistoryError(409, 'Saved history is too large; retained on disk for recovery');
    const saved = savedSchema.parse(JSON.parse(await readFile(file, 'utf8')) as unknown);
    if (saved.history.draft.saveKey !== saveKey)
      throw new TitleHistoryError(409, 'Saved history belongs to another save');
    return saved;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function readSavedTitleDraft(
  database: sqlite3.Database,
  saveKey: string,
): Promise<SavedTitleDraft | null> {
  const stored = await readStoredTitleDraft(database, saveKey),
    pending = await readTourReignDrafts(database);
  if (!pending.length) return stored;
  const state = await readTitleState(database);
  const history = stored?.history ?? {
    draft: { version: 1 as const, saveKey, snapshot: state.snapshot, scopes: [] },
    unparsed: [],
    notices: [],
  };
  return {
    revision: stored?.revision ?? 0,
    updatedAt: pending.reduce(
      (latest, row) => (row.updated_at > latest ? row.updated_at : latest),
      stored?.updatedAt ?? '',
    ),
    history: {
      ...history,
      draft: mergeTourReignDrafts(history.draft, pending),
      notices: [
        ...new Set([
          ...history.notices,
          'Includes reviewed tour-linked boundaries. Unknown dates remain unfinished; current title holders are unchanged.',
        ]),
      ],
    },
  };
}

export function getSavedTitleDraft(selected: sqlite3.Database): Promise<SavedTitleDraft | null> {
  return withTitleConnection(selected, false, async (database) =>
    readSavedTitleDraft(database, (await readTitleState(database)).saveKey),
  );
}

/** Sidecar authoring state, not canonical reigns: never changes current titles or SQLite. */
export function saveUnfinishedTitleDraft(
  selected: sqlite3.Database,
  value: unknown,
): Promise<SavedTitleDraft> {
  const input = z
    .strictObject({ revision: z.number().int().nonnegative(), history: titleImportSchema })
    .parse(value);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    if (input.history.draft.saveKey !== state.saveKey)
      throw new TitleHistoryError(409, 'Draft belongs to another save');
    input.history.draft.scopes.forEach((scope) =>
      scope.reigns.forEach((reign) => Object.assign(reign, reignYears(reign))),
    );
    const file = await draftPath(database, state.saveKey),
      lock = `${file}.lock`,
      temporary = `${file}.${randomUUID()}.tmp`;
    await mkdir(dirname(file), { recursive: true });
    let handle;
    try {
      handle = await open(lock, 'wx', 0o600);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')
        throw new TitleHistoryError(
          409,
          'Unfinished history is being saved; retry. No draft was overwritten.',
        );
      throw error;
    }
    try {
      const previous = await readStoredTitleDraft(database, state.saveKey);
      if ((previous?.revision ?? 0) !== input.revision)
        throw new TitleHistoryError(
          409,
          'Saved unfinished history changed. Load/export it before replacing it; your browser draft is retained.',
        );
      const saved: SavedTitleDraft = {
        revision: input.revision + 1,
        updatedAt: new Date().toISOString(),
        history: input.history,
      };
      const text = JSON.stringify(saved);
      if (Buffer.byteLength(text) > 2_000_000)
        throw new TitleHistoryError(400, 'Unfinished history must be under 2 MB');
      const output = await open(temporary, 'wx', 0o600);
      try {
        await output.writeFile(text);
        await output.sync();
      } finally {
        await output.close();
      }
      await rename(temporary, file);
      return (await readSavedTitleDraft(database, state.saveKey)) ?? saved;
    } finally {
      await handle.close();
      try {
        await unlink(temporary).catch((error) => {
          if (!missing(error)) throw error;
        });
      } finally {
        await unlink(lock);
      }
    }
  });
}
