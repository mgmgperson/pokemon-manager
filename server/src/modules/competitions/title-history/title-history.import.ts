import sqlite3 from 'sqlite3';
import { z } from 'zod';
import { withTitleConnection } from './title-history.service';
import { readTitleState, scopeKey } from './title-history.repository';
import { parseTitleDraft, titleImportSchema, TitleHistoryError } from './title-history.validation';
import type { ScopeDraft, TitleDraft, TitleState } from './title-history.types';
import { reignYears } from './title-history.years';

export interface TitleImport {
  draft: TitleDraft;
  unparsed: Array<{ line: number; text: string }>;
  notices: string[];
}

export function parseTitleSource(state: TitleState, text: string, filename: string): TitleImport {
  const draft: TitleDraft = {
    version: 1,
    saveKey: state.saveKey,
    snapshot: state.snapshot,
    scopes: [],
  };
  const unparsed: TitleImport['unparsed'] = [];
  let selected: ScopeDraft | null = null;
  let regionName = '';
  let asOf = '';
  const names = new Map<string, number[]>();
  const normalized = (value: string): string =>
    value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  for (const trainer of state.trainers)
    names.set(normalized(trainer.name), [
      ...(names.get(normalized(trainer.name)) ?? []),
      trainer.id,
    ]);
  const select = (name: string, elite: boolean): ScopeDraft => {
    const global = name === 'Grand Champion';
    const region = state.regions.find((entry) => normalized(entry.name) === normalized(name));
    const candidate: ScopeDraft = {
      kind: global ? 'grand_champion' : elite ? 'elite_four' : 'champion',
      region_id: region?.id ?? null,
      region_name: global ? 'Global' : (region?.name ?? name),
      adopt: false,
      reigns: [],
    };
    const existing = draft.scopes.find(
      (scope) =>
        scopeKey(scope) === scopeKey(candidate) && scope.region_name === candidate.region_name,
    );
    if (existing) return existing;
    draft.scopes.push(candidate);
    return candidate;
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    if (/^As of:/i.test(line)) {
      asOf = line;
      return;
    }
    const header = /^(.+?):\s*\(Official Establishment:.*\)$/i.exec(line);
    if (header) {
      regionName = header[1].trim();
      selected = select(regionName, false);
      return;
    }
    if (/^E4:\s*$/i.test(line) && regionName && regionName !== 'Grand Champion') {
      selected = select(regionName, true);
      return;
    }
    const reign = /^(.+?):\s*(\d{4})(?:\s*[-–]\s*(\d{4}|present))?\s*$/i.exec(line);
    if (!selected || !reign) {
      unparsed.push({ line: index + 1, text: raw });
      return;
    }
    const sourceName = reign[1].trim() === 'N' ? 'Natural Harmonia Gropius' : reign[1];
    const matches = names.get(normalized(sourceName)) ?? [];
    const trainer =
      matches.length === 1 ? state.trainers.find((entry) => entry.id === matches[0]) : undefined;
    selected.reigns.push({
      key: `source-${index + 1}`,
      id: null,
      trainer_id: trainer?.id ?? null,
      trainer_name: trainer?.name ?? reign[1].trim(),
      starts_on: '',
      ends_on: /^present$/i.test(reign[3] ?? '') ? null : '',
      starts_year: Number(reign[2]),
      ...(!/^present$/i.test(reign[3] ?? '') ? { ends_year: Number(reign[3] ?? reign[2]) } : {}),
      source_ref: `${filename}:${index + 1} | ${line}`,
      notes: asOf || null,
    });
  });
  if (draft.scopes.length === 0)
    throw new TitleHistoryError(
      400,
      'No supported history section format found. Import a draft JSON or the authored region/E4 history text.',
    );
  return {
    draft: parseTitleDraft(draft),
    unparsed,
    notices: [
      'Year ranges can be saved as unfinished history and used for lookup. Exact dates are required only to finalize canonical timelines.',
      'Unique exact names are suggested; missing/ambiguous names and unsupported regions remain held.',
      'Nothing is adopted automatically. Establishment dates do not change world rules or PWTR admission dates.',
    ],
  };
}

export async function importTitleSource(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TitleImport> {
  const input = z
    .strictObject({ text: z.string().min(1).max(1500000), filename: z.string().min(1).max(200) })
    .safeParse(value);
  if (!input.success)
    throw new TitleHistoryError(
      400,
      'Provide file text and a display filename (not a server filesystem path).',
    );
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTitleState(database);
    if (input.data.text.trimStart().startsWith('{')) {
      let decoded: unknown;
      try {
        decoded = JSON.parse(input.data.text);
      } catch {
        throw new TitleHistoryError(400, 'Invalid JSON file');
      }
      const envelope =
        decoded && typeof decoded === 'object' && 'draft' in decoded
          ? titleImportSchema.parse(decoded)
          : null;
      const draft = envelope?.draft ?? parseTitleDraft(decoded);
      draft.scopes.forEach((scope) =>
        scope.reigns.forEach((reign) => Object.assign(reign, reignYears(reign))),
      );
      if (draft.saveKey !== state.saveKey)
        throw new TitleHistoryError(409, 'This JSON draft belongs to a different save.');
      return {
        draft,
        unparsed: envelope?.unparsed ?? [],
        notices: [
          ...(envelope?.notices ?? []),
          ...(draft.snapshot === state.snapshot
            ? []
            : [
                'Save context changed. Inspect it and explicitly refresh the draft context before review.',
              ]),
        ],
      };
    }
    return parseTitleSource(state, input.data.text, input.data.filename);
  });
}
