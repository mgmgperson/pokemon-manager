import { RequestError } from '../../../infrastructure/http/request-error';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { readTitleState } from './title-history.repository';
import {
  parseTitleDraft,
  scopeKey,
  titleImportSchema,
  type ReignDraft,
  type ScopeDraft,
  type TitleDraft,
  type TitleImport,
} from './title-history.validation';
import type { TitleKind, TitleState, TitleTrainer } from './title-history.types';
import { reignYears } from './title-history.years';

const GRAND_CHAMPION = 'Grand Champion';
const SECTION_HEADER = /^(.+?):\s*\(Official Establishment:.*\)$/i;
const ELITE_FOUR_HEADER = /^E4:\s*$/i;
const REIGN_LINE = /^(.+?):\s*(\d{4})(?:\s*[-–]\s*(\d{4}|present))?\s*$/i;
// The authored source abbreviates this trainer as a single letter.
const SOURCE_ALIASES = new Map([['N', 'Natural Harmonia Gropius']]);
const IMPORT_NOTICES = [
  'Year ranges can be saved as unfinished history and used for lookup. Exact dates are required only to finalize canonical timelines.',
  'Unique exact names are suggested; missing/ambiguous names and unsupported regions remain held.',
  'Nothing is adopted automatically. Establishment dates do not change world rules or PWTR admission dates.',
];

const normalized = (value: string): string => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

interface SourceParse {
  state: TitleState;
  filename: string;
  trainersByName: Map<string, TitleTrainer[]>;
  scopes: ScopeDraft[];
  unparsed: TitleImport['unparsed'];
  section: string;
  selected: ScopeDraft | null;
  asOf: string;
}

/** The scope a source section describes, reusing an existing one with the same identity. */
function selectScope(parse: SourceParse, name: string, elite: boolean): ScopeDraft {
  const global = name === GRAND_CHAMPION;
  const region = parse.state.regions.find((entry) => normalized(entry.name) === normalized(name));
  let kind: TitleKind = elite ? 'elite_four' : 'champion';
  if (global) kind = 'grand_champion';
  const candidate: ScopeDraft = {
    kind,
    region_id: region?.id ?? null,
    region_name: global ? 'Global' : (region?.name ?? name),
    adopt: false,
    reigns: [],
  };
  const existing = parse.scopes.find(
    (scope) =>
      scopeKey(scope) === scopeKey(candidate) && scope.region_name === candidate.region_name,
  );
  if (existing) return existing;
  parse.scopes.push(candidate);
  return candidate;
}

/** A year-level reign row; only a unique exact name match suggests a trainer. */
function reignRow(
  parse: SourceParse,
  match: RegExpExecArray,
  raw: string,
  line: number,
): ReignDraft {
  const [, name, startYear] = match;
  const endText = match.at(3);
  const ongoing = /^present$/i.test(endText ?? '');
  const matches =
    parse.trainersByName.get(normalized(SOURCE_ALIASES.get(name.trim()) ?? name)) ?? [];
  const trainer = matches.length === 1 ? matches[0] : undefined;
  return {
    key: `source-${line}`,
    id: null,
    trainer_id: trainer?.id ?? null,
    trainer_name: trainer?.name ?? name.trim(),
    starts_on: '',
    ends_on: ongoing ? null : '',
    starts_year: Number(startYear),
    ...(ongoing ? {} : { ends_year: Number(endText ?? startYear) }),
    source_ref: `${parse.filename}:${line} | ${raw.trim()}`,
    notes: parse.asOf || null,
  };
}

function parseLine(parse: SourceParse, raw: string, lineNumber: number): void {
  const line = raw.trim();
  if (!line) return;
  const header = SECTION_HEADER.exec(line);
  const reign = REIGN_LINE.exec(line);
  if (/^As of:/i.test(line)) parse.asOf = line;
  else if (header) {
    parse.section = header[1].trim();
    parse.selected = selectScope(parse, parse.section, false);
  } else if (ELITE_FOUR_HEADER.test(line) && parse.section && parse.section !== GRAND_CHAMPION) {
    parse.selected = selectScope(parse, parse.section, true);
  } else if (parse.selected && reign)
    parse.selected.reigns.push(reignRow(parse, reign, raw, lineNumber));
  else parse.unparsed.push({ line: lineNumber, text: raw });
}

/** Parses the authored region/E4 history text into an unadopted, year-level draft. */
export function parseTitleSource(state: TitleState, text: string, filename: string): TitleImport {
  const parse: SourceParse = {
    state,
    filename,
    trainersByName: Map.groupBy(state.trainers, (trainer) => normalized(trainer.name)),
    scopes: [],
    unparsed: [],
    section: '',
    selected: null,
    asOf: '',
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    parseLine(parse, raw, index + 1);
  });
  if (parse.scopes.length === 0) {
    throw new RequestError(
      400,
      'No supported history section format found. Import a draft JSON or the authored region/E4 history text.',
    );
  }
  const draft: TitleDraft = {
    version: 1,
    saveKey: state.saveKey,
    snapshot: state.snapshot,
    scopes: parse.scopes,
  };
  return { draft: parseTitleDraft(draft), unparsed: parse.unparsed, notices: [...IMPORT_NOTICES] };
}

/** Restores year fields older drafts kept only in their source references. */
export function withReignYears(draft: TitleDraft): void {
  for (const reign of draft.scopes.flatMap((scope) => scope.reigns)) {
    Object.assign(reign, reignYears(reign));
  }
}

function importJson(state: TitleState, text: string): TitleImport {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    throw new RequestError(400, 'Invalid JSON file');
  }
  const isEnvelope = typeof decoded === 'object' && decoded !== null && 'draft' in decoded;
  const envelope = isEnvelope ? titleImportSchema.parse(decoded) : null;
  const draft = envelope?.draft ?? parseTitleDraft(decoded);
  withReignYears(draft);
  if (draft.saveKey !== state.saveKey) {
    throw new RequestError(409, 'This JSON draft belongs to a different save.');
  }
  const notices = [...(envelope?.notices ?? [])];
  if (draft.snapshot !== state.snapshot) {
    notices.push(
      'Save context changed. Inspect it and explicitly refresh the draft context before review.',
    );
  }
  return { draft, unparsed: envelope?.unparsed ?? [], notices };
}

const importInput = z.strictObject({
  text: z.string().min(1).max(1500000),
  filename: z.string().min(1).max(200),
});

export async function importTitleSource(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TitleImport> {
  const input = importInput.safeParse(value);
  if (!input.success) {
    throw new RequestError(
      400,
      'Provide file text and a display filename (not a server filesystem path).',
    );
  }
  const { text, filename } = input.data;
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    return text.trimStart().startsWith('{')
      ? importJson(state, text)
      : parseTitleSource(state, text, filename);
  });
}
