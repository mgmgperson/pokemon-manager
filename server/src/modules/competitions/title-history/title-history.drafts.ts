import { RequestError } from '../../../infrastructure/http/request-error';
import { companionFolder } from '../../../infrastructure/database/saveCompanions';
import { saveFilePath, withSaveConnection } from '../../../infrastructure/database/save-connection';
import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { readTitleState } from './title-history.repository';
import { withReignYears } from './title-history.import';
import { titleImportSchema } from './title-history.validation';
import { mergeTourReignDrafts, readTourReignDrafts } from '../tours/tour-reign-draft.repository';

// Unfinished history lives in a sidecar file next to the save, not in SQLite.
const MAX_SIDECAR_BYTES = 2_000_000;
const TOUR_BOUNDARIES_NOTICE =
  'Includes reviewed tour-linked boundaries. Unknown dates remain unfinished; current title holders are unchanged.';
const savedSchema = z.strictObject({
  revision: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
  history: titleImportSchema,
});
const saveInput = z.strictObject({
  revision: z.number().int().nonnegative(),
  history: titleImportSchema,
});
export type SavedTitleDraft = z.infer<typeof savedSchema>;

const isMissingFile = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

async function sidecarPath(database: sqlite3.Database, saveKey: string): Promise<string> {
  const file = await saveFilePath(database);
  if (!file) throw new RequestError(409, 'A file-backed save is required');
  return join(companionFolder(file), `${saveKey}.json`);
}

async function readSidecar(file: string, saveKey: string): Promise<SavedTitleDraft | null> {
  try {
    if ((await stat(file)).size > MAX_SIDECAR_BYTES) {
      throw new RequestError(409, 'Saved history is too large; retained on disk for recovery');
    }
    const saved = savedSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    if (saved.history.draft.saveKey !== saveKey) {
      throw new RequestError(409, 'Saved history belongs to another save');
    }
    return saved;
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
}

/** The sidecar history, overlaid with tour-linked boundaries saved with tours. */
export async function readSavedTitleDraft(
  database: sqlite3.Database,
  saveKey: string,
): Promise<SavedTitleDraft | null> {
  const stored = await readSidecar(await sidecarPath(database, saveKey), saveKey);
  const pending = await readTourReignDrafts(database);
  if (!pending.length) return stored;
  const snapshot = stored ? '' : (await readTitleState(database)).snapshot;
  const history = stored?.history ?? {
    draft: { version: 1 as const, saveKey, snapshot, scopes: [] },
    unparsed: [],
    notices: [],
  };
  const updatedAt = pending
    .map((row) => row.updated_at)
    .reduce((latest, value) => (value > latest ? value : latest), stored?.updatedAt ?? '');
  return {
    revision: stored?.revision ?? 0,
    updatedAt,
    history: {
      ...history,
      draft: mergeTourReignDrafts(history.draft, pending),
      notices: [...new Set([...history.notices, TOUR_BOUNDARIES_NOTICE])],
    },
  };
}

export function getSavedTitleDraft(selected: sqlite3.Database): Promise<SavedTitleDraft | null> {
  return withSaveConnection(selected, false, async (database) =>
    readSavedTitleDraft(database, (await readTitleState(database)).saveKey),
  );
}

async function writeAtomically(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const output = await open(temporary, 'wx', 0o600);
    try {
      await output.writeFile(text);
      await output.sync();
    } finally {
      await output.close();
    }
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    });
  }
}

// One server process owns the sidecars; queue saves so revision checks cannot interleave.
let saveQueue: Promise<unknown> = Promise.resolve();

/** Sidecar authoring state, not canonical reigns: never changes current titles or SQLite. */
export function saveUnfinishedTitleDraft(
  selected: sqlite3.Database,
  value: unknown,
): Promise<SavedTitleDraft> {
  const input = saveInput.parse(value);
  const save = (): Promise<SavedTitleDraft> =>
    withSaveConnection(selected, false, async (database) => {
      const { saveKey } = await readTitleState(database);
      if (input.history.draft.saveKey !== saveKey) {
        throw new RequestError(409, 'Draft belongs to another save');
      }
      withReignYears(input.history.draft);
      const file = await sidecarPath(database, saveKey);
      const previous = await readSidecar(file, saveKey);
      if ((previous?.revision ?? 0) !== input.revision) {
        throw new RequestError(
          409,
          'Saved unfinished history changed. Load/export it before replacing it; your browser draft is retained.',
        );
      }
      const saved: SavedTitleDraft = {
        revision: input.revision + 1,
        updatedAt: new Date().toISOString(),
        history: input.history,
      };
      const text = JSON.stringify(saved);
      if (Buffer.byteLength(text) > MAX_SIDECAR_BYTES) {
        throw new RequestError(400, 'Unfinished history must be under 2 MB');
      }
      await writeAtomically(file, text);
      return (await readSavedTitleDraft(database, saveKey)) ?? saved;
    });
  const result = saveQueue.then(save, save);
  saveQueue = result.catch(() => undefined);
  return result;
}
