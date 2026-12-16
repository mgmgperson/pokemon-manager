import { mkdir, readFile, realpath, writeFile } from 'fs/promises';
import { basename, dirname, join, resolve } from 'path';
import { parseArgs } from 'util';
import sqlite3 from 'sqlite3';
import { z } from 'zod';
import { closeDatabase, openDatabase, queryAll } from '../infrastructure/database/sqlite';
import { createVerifiedBackup } from '../infrastructure/database/verifiedBackup';
import { readTitleState } from '../modules/competitions/title-history/title-history.repository';
import { findTrainer, regionName } from '../modules/competitions/title-history/title-history.lookup';
import { parsePeopleTours, parseTourList } from '../modules/competitions/tours/history-tours';
import {
  parseSeasonEvents,
  type SeasonParse,
  type SeasonProblem,
  type SeasonTour,
} from '../modules/competitions/tours/season-events';
import {
  planSeasonTours,
  type SeasonDecisions,
  type PlannedTour,
  type SeasonPerson,
  type SkippedTour,
} from '../modules/competitions/tours/season-tour-plan';
import { importPlannedTour, type ImportedTour } from '../modules/competitions/tours/season-tour-import';
import { readTourState, type TourState } from '../modules/competitions/tours/tour.repository';

const USAGE = `Usage:
  import-season-tours --database <save.sqlite> --out <dir> [--from YYYY-MM] [--to YYYY-MM]
      [--decisions decisions.json] <tour notes>...
  import-season-tours --database <save.sqlite> --out <dir> --apply --plan <dir>/plan.json
      --backup <new backup path> [same --from/--to/--decisions] <tour notes>...

Tour notes are season "<YYYY-YY> Events.txt" files, "Tours.txt" or "People:Tours.txt".
Without --apply nothing in the save changes: the import runs on a copy in <dir>.`;

const MONTH = /^\d{4}-\d{2}$/;
const trainerId = z.number().int().positive();
const decisionsSchema = z.strictObject({
  names: z.record(z.string().regex(/^[A-Za-z]+:.+$/), trainerId).default({}),
  lines: z
    .record(
      z.string(),
      z.strictObject({
        confirmed: z.boolean().optional(),
        championSwap: z.boolean().optional(),
        host: z.string().min(1).optional(),
      }),
    )
    .default({}),
});
const planSchema = z.object({
  tours: z.array(z.object({ source: z.string(), digest: z.string().length(64) })),
});

interface Options {
  database: string;
  events: string[];
  out: string;
  from?: string;
  to?: string;
  decisions?: string;
  apply: boolean;
  plan?: string;
  backup?: string;
}

function readOptions(): Options {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      database: { type: 'string' },
      out: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      decisions: { type: 'string' },
      apply: { type: 'boolean', default: false },
      plan: { type: 'string' },
      backup: { type: 'string' },
    },
  });
  const { database, out } = values;
  const events = positionals;
  if (!database || !events.length || !out) throw new Error(USAGE);
  for (const month of [values.from, values.to]) {
    if (month !== undefined && !MONTH.test(month)) throw new Error('--from and --to use YYYY-MM');
  }
  if (values.apply && (!values.plan || !values.backup)) throw new Error('--apply needs --plan and --backup');
  return { ...values, database, events, out, apply: values.apply };
}

const sourceKey = (tour: SeasonTour): string => `${tour.file}:${String(tour.line)}`;
const tourMonth = (tour: SeasonTour): string => `${String(tour.year)}-${String(tour.month).padStart(2, '0')}`;

function parseNotes(file: string, contents: string): SeasonParse {
  if (file === 'People:Tours.txt') return parsePeopleTours(file, contents);
  if (file === 'Tours.txt') return parseTourList(file, contents);
  return parseSeasonEvents(file, contents);
}

async function readSeasons(options: Options): Promise<{ tours: SeasonTour[]; problems: SeasonProblem[] }> {
  const parsed = await Promise.all(
    options.events.map(async (path) => parseNotes(basename(path), await readFile(path, 'utf8'))),
  );
  const inRange = (tour: SeasonTour): boolean =>
    (!options.from || tourMonth(tour) >= options.from) && (!options.to || tourMonth(tour) <= options.to);
  return {
    tours: parsed.flatMap((entry) => entry.tours).filter(inRange),
    problems: parsed.flatMap((entry) => entry.problems),
  };
}

async function readDecisions(path: string | undefined): Promise<SeasonDecisions> {
  return decisionsSchema.parse(path ? JSON.parse(await readFile(path, 'utf8')) : {});
}

/** Copies the save and its unfinished-history sidecar, re-keyed for the copy's save identity. */
async function makeWorkingCopy(source: sqlite3.Database, sourcePath: string, out: string): Promise<string> {
  const copyPath = join(out, 'save-copy.sqlite');
  await createVerifiedBackup(source, copyPath);
  const sourceKey = (await readTitleState(source)).saveKey;
  const copy = await openDatabase(copyPath, sqlite3.OPEN_READONLY);
  const copyKey = await readTitleState(copy).then((state) => state.saveKey).finally(() => closeDatabase(copy));
  const sidecar = join(dirname(sourcePath), 'title-history-drafts', `${sourceKey}.json`);
  const saved = JSON.parse(await readFile(sidecar, 'utf8')) as { history: { draft: { saveKey: string } } };
  saved.history.draft.saveKey = copyKey;
  await mkdir(join(out, 'title-history-drafts'), { recursive: true });
  await writeFile(join(out, 'title-history-drafts', `${copyKey}.json`), JSON.stringify(saved));
  return copyPath;
}

async function readPeople(database: sqlite3.Database): Promise<SeasonPerson[]> {
  return queryAll<SeasonPerson>(
    database,
    "SELECT id, COALESCE(fname,'') AS fname, COALESCE(lname,'') AS lname, COALESCE(peak_rating, pwtr_rating) AS peak FROM trainer",
  );
}

/** When either trainer's latest tour in this run ended, so the next one starts after it. */
function latestEnd(lastEnd: ReadonlyMap<number, string>, entry: PlannedTour): string | undefined {
  const ends = [lastEnd.get(entry.holderId), lastEnd.get(entry.challengerId)];
  return ends.filter((date) => date !== undefined).sort((a, b) => a.localeCompare(b)).at(-1);
}

function recordEnd(lastEnd: Map<number, string>, entry: PlannedTour, tour: ImportedTour): void {
  const endsOn = tour.draft.record.tour.ends_on;
  if (!endsOn) return;
  lastEnd.set(entry.holderId, endsOn);
  lastEnd.set(entry.challengerId, endsOn);
}

interface RunResult {
  imported: { planned: PlannedTour; tour: ImportedTour }[];
  failed: { planned: PlannedTour; reason: string }[];
}

async function runImport(
  selected: sqlite3.Database,
  planned: readonly PlannedTour[],
  expected: Map<string, string> | null,
): Promise<RunResult> {
  const result: RunResult = { imported: [], failed: [] };
  const lastEnd = new Map<number, string>();
  for (const entry of planned) {
    const key = sourceKey(entry.source);
    if (expected && !expected.has(key)) {
      result.failed.push({ planned: entry, reason: 'Not in the reviewed plan' });
      continue;
    }
    try {
      const notBefore = latestEnd(lastEnd, entry);
      const tour = await importPlannedTour(selected, entry, { apply: true, expected: expected?.get(key), notBefore });
      recordEnd(lastEnd, entry, tour);
      result.imported.push({ planned: entry, tour });
      process.stdout.write(`. ${key}\n`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      result.failed.push({ planned: entry, reason });
      process.stdout.write(`x ${key}: ${reason}\n`);
      if (expected) break;
    }
  }
  return result;
}

function reviewSheet(state: TourState, result: RunResult, skipped: SkippedTour[], problems: SeasonProblem[]): string {
  const name = (id: number | null): string => findTrainer(state.title, id)?.name ?? `#${String(id)}`;
  const rows = result.imported.map(({ planned, tour }) => {
    const record = tour.draft.record.tour;
    const seat = planned.scope
      ? `${regionName(state.title, planned.scope.region_id)} ${planned.scope.kind}`
      : 'friendly';
    const change = planned.winnerId === planned.challengerId ? 'title change' : 'defence';
    const outcome = planned.scope ? change : `won by ${name(planned.winnerId)}`;
    const favored = planned.favoredId === null ? 'even' : `${planned.strength} → ${name(planned.favoredId)}`;
    const notes = [...planned.notes, tour.attempt > 1 ? `seed attempt ${String(tour.attempt)}` : ''].filter(Boolean);
    const series = planned.source.series.map((entry) => [entry.wins_a, entry.wins_b].join('-')).join(' ');
    const cells = [
      `${record.starts_on}–${record.ends_on ?? '?'}`,
      regionName(state.title, planned.hostRegionId),
      seat,
      `${name(planned.holderId)} vs ${name(planned.challengerId)}`,
      series,
      outcome,
      favored,
      notes.join('; '),
    ];
    return `| ${cells.join(' | ')} |`;
  });
  const listed = (title: string, lines: string[]): string =>
    lines.length ? `\n## ${title} (${String(lines.length)})\n\n${lines.join('\n')}\n` : '';
  return [
    `# Season tour import review\n\nImported on the copy: ${String(result.imported.length)}. Skipped: ${String(skipped.length)}. Failed: ${String(result.failed.length)}. Unreadable lines: ${String(problems.length)}.\n`,
    '| Dates | Host | Seat | Holder vs challenger | Series | Outcome | Favoured | Notes |\n| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    listed('Failed', result.failed.map(({ planned, reason }) => `- ${sourceKey(planned.source)} \`${planned.source.text}\`: ${reason}`)),
    listed('Skipped', skipped.map(({ source, reason }) => `- ${sourceKey(source)} \`${source.text}\`: ${reason}`)),
    listed('Unreadable lines', problems.map((problem) => `- ${problem.file}:${String(problem.line)} \`${problem.text.trim()}\`: ${problem.message}`)),
  ].join('\n');
}

async function withSelected<T>(path: string, mode: number, work: (database: sqlite3.Database) => Promise<T>): Promise<T> {
  const database = await openDatabase(path, mode);
  try {
    return await work(database);
  } finally {
    await closeDatabase(database);
  }
}

async function plan(selected: sqlite3.Database, options: Options) {
  const { tours, problems } = await readSeasons(options);
  const state = await readTourState(selected, null);
  const people = await readPeople(selected);
  return { state, problems, ...planSeasonTours(state, people, tours, await readDecisions(options.decisions)) };
}

async function propose(options: Options, databasePath: string): Promise<void> {
  await mkdir(options.out, { recursive: true });
  const copyPath = await withSelected(databasePath, sqlite3.OPEN_READONLY, (source) =>
    makeWorkingCopy(source, databasePath, options.out),
  );
  await withSelected(copyPath, sqlite3.OPEN_READWRITE, async (copy) => {
    const { state, problems, planned, skipped } = await plan(copy, options);
    const result = await runImport(copy, planned, null);
    const tours = result.imported.map(({ planned: entry, tour }) => ({ source: sourceKey(entry.source), digest: tour.digest }));
    await writeFile(join(options.out, 'plan.json'), `${JSON.stringify({ database: databasePath, tours }, null, 2)}\n`);
    await writeFile(join(options.out, 'review.md'), reviewSheet(state, result, skipped, problems));
    process.stdout.write(`Wrote ${join(options.out, 'review.md')} and plan.json (${String(tours.length)} tours)\n`);
  });
}

async function apply(options: Options, databasePath: string): Promise<void> {
  const reviewed = planSchema.parse(JSON.parse(await readFile(options.plan ?? '', 'utf8')));
  const expected = new Map(reviewed.tours.map((tour) => [tour.source, tour.digest]));
  await withSelected(databasePath, sqlite3.OPEN_READWRITE, async (database) => {
    await createVerifiedBackup(database, resolve(options.backup ?? ''));
    const { planned } = await plan(database, options);
    const result = await runImport(database, planned, expected);
    process.stdout.write(`Saved ${String(result.imported.length)} tours; ${String(result.failed.length)} stopped.\n`);
    if (result.failed.length) process.exitCode = 1;
  });
}

async function main(): Promise<void> {
  const options = readOptions();
  const databasePath = await realpath(resolve(options.database));
  await (options.apply ? apply(options, databasePath) : propose(options, databasePath));
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
