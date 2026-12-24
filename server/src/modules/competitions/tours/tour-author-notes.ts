import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { companionFolder } from '../../../infrastructure/database/saveCompanions';
import { saveFilePath } from '../../../infrastructure/database/save-connection';

// The author's notes about one save's past, kept beside that save and never in the repository.
// A save without them has no known tours and no ranking lists.

const titleKind = z.enum(['grand_champion', 'champion', 'elite_four']);
const year = z.number().int();

const knownToursSchema = z.strictObject({
  tours: z.array(
    z.strictObject({
      name: z.string(),
      year,
      month: z.number().int().min(1).max(12),
      title: titleKind,
      region: z.string().nullable(),
      /** The holder won; otherwise the title changed hands. */
      defence: z.boolean().default(false),
      winner: z.string(),
      loser: z.string(),
      /** Null when the notes do not say. */
      host: z.string().nullable(),
      /** The author's series scores, the winner's wins first. */
      series: z.array(z.tuple([z.number().int(), z.number().int()])),
    }),
  ),
  /** Seats the trainer was given that year after the holder retired, moved up or was banned. */
  untoured: z.array(z.strictObject({ trainer: z.string(), year, title: titleKind, region: z.string() })),
  away: z.array(z.strictObject({ trainer: z.string(), years: z.array(year) })),
});
/** The author's world ranking lists, best first. */
const rankingsSchema = z.array(z.strictObject({ year, names: z.array(z.string()) }));

export interface AuthorNotes {
  known: z.infer<typeof knownToursSchema>;
  rankings: z.infer<typeof rankingsSchema>;
}

async function readNotes<T>(file: string, schema: z.ZodType<T>, missing: T): Promise<T> {
  const text = await readFile(file, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  });
  return text === null ? missing : schema.parse(JSON.parse(text));
}

export async function readAuthorNotes(database: sqlite3.Database, saveKey: string): Promise<AuthorNotes> {
  const savePath = await saveFilePath(database);
  const noTours: AuthorNotes['known'] = { tours: [], untoured: [], away: [] };
  if (!savePath) return { known: noTours, rankings: [] };
  const file = (name: string): string => join(companionFolder(savePath), `${saveKey}.${name}.json`);
  const [known, rankings] = await Promise.all([
    readNotes(file('known-tours'), knownToursSchema, noTours),
    readNotes(file('rankings'), rankingsSchema, []),
  ]);
  return { known, rankings };
}
