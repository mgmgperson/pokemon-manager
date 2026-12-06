import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { readTourState, type TourState } from './tour.repository';
import { withTitleConnection } from '../title-history/title-history.service';
import { isTitleDate, TitleHistoryError } from '../title-history/title-history.validation';
import { tourScopeSchema } from './tour.validation';
import { readSavedTitleDraft } from '../title-history/title-history.drafts';
import { reignPresence } from '../title-history/title-history.years';
import type { TitleDraft, TitleScopeKey } from '../title-history/title-history.types';
import { validHistoryDate, winTiming } from './tour-history-dates';

const id = z.number().int().positive();
const winnerSchema = z.strictObject({
  trainer_id: id,
  region_id: id,
  won_on: z.string().refine(validHistoryDate, 'Use YYYY-MM or YYYY-MM-DD'),
  source_ref: z.string().trim().min(1).max(1000),
});
const inputSchema = z.strictObject({
  saveKey: z.string().length(64),
  snapshot: z.string().length(64),
  tourId: id.nullable(),
  as_of: z.iso.date(),
  region_id: id,
  scope: tourScopeSchema.nullable(),
  incumbent_id: id.nullable(),
  seed: z.string().min(1).max(200),
  page: z.number().int().min(1).max(100000),
  pageSize: z.number().int().min(1).max(50),
  reviewed_winners: z.array(winnerSchema).max(200),
  confirmWinnerContext: z.boolean(),
  historyRevision: z.number().int().nonnegative().optional(),
});
export type TourMatchupInput = z.infer<typeof inputSchema>;
export interface TourCandidate {
  id: number;
  name: string;
  age: number | null;
  reasons: string[];
  uncertain?: boolean;
}
export interface TourMatchupPage {
  incumbents: TourCandidate[];
  candidates: TourCandidate[];
  total: number;
  warnings: string[];
}
export interface TourParticipation {
  trainer_id: number;
  region_id: number | null;
  on_date: string;
  description: string;
  winner: number;
}

export async function readParticipation(
  database: sqlite3.Database,
  asOf: string,
): Promise<TourParticipation[]> {
  return queryAll<TourParticipation>(
    database,
    `SELECT tb.trainer_id,b.region_id,substr(tb.awarded_at,1,10) AS on_date,
      b.name AS description,CASE WHEN substr(b.code,-7)='_winner' THEN 1 ELSE 0 END AS winner
    FROM trainer_badge tb JOIN badge b ON b.id=tb.badge_id LEFT JOIN tournament_event awarded_event ON awarded_event.id=tb.source_event_id
    WHERE b.category='conference' AND substr(tb.awarded_at,1,10)<=?
      AND (tb.source_event_id IS NULL OR awarded_event.status='completed')
    UNION ALL
    SELECT DISTINCT tm.trainer_id,tt.region_id,substr(te.start_date,1,10),tt.name,0
    FROM team_member tm JOIN tournament_participant p ON p.id=tm.participant_id
      JOIN stage_event se ON se.id=p.stage_event_id JOIN tournament_event te ON te.id=se.tournament_event_id
      JOIN tournament_template tt ON tt.id=te.template_id
    WHERE te.status IN ('ongoing','completed') AND substr(te.start_date,1,10)<=?`,
    [asOf, asOf],
  );
}

export function buildTourMatchupPage(
  state: TourState,
  input: TourMatchupInput,
  participation: readonly TourParticipation[],
  random: () => number,
  history: TitleDraft | null = null,
): TourMatchupPage {
  const title = state.title,
    trainers = new Map(title.trainers.map((trainer) => [trainer.id, trainer]));
  if (input.as_of > title.gameDate)
    throw new TitleHistoryError(400, 'Suggestion date is after the save clock.');
  if (!title.regions.some((region) => region.id === input.region_id))
    throw new TitleHistoryError(400, 'Unknown host region.');
  if (
    input.scope &&
    ((input.scope.kind === 'grand_champion') !== (input.scope.region_id === null) ||
      (input.scope.region_id !== null &&
        !title.regions.some((region) => region.id === input.scope!.region_id)))
  )
    throw new TitleHistoryError(400, 'Unknown contested title scope.');
  if (
    input.incumbent_id !== null &&
    !title.trainers.some((trainer) => trainer.id === input.incumbent_id)
  )
    throw new TitleHistoryError(400, 'Unknown participant A.');
  if (input.reviewed_winners.length && !input.confirmWinnerContext)
    throw new TitleHistoryError(400, 'Confirm the supplied winner context before using it.');
  const warnings = [
    'Suggestions are plausibility signals, not formal qualifiers or historical rankings. No trainer, winner, tour or title is written.',
    'Current active status/PWTR are not evidence of historical participation. Unknown birthdates remain unknown; there is no invented retirement-age cutoff.',
  ];
  const evidence = [...participation];
  for (const winner of input.reviewed_winners) {
    const trainer = trainers.get(winner.trainer_id);
    if (
      !trainer ||
      !title.regions.some((region) => region.id === winner.region_id) ||
      !winTiming(winner.won_on, input.as_of) ||
      (trainer.birthdate &&
        isTitleDate(trainer.birthdate) &&
        trainer.birthdate.slice(0, winner.won_on.length) > winner.won_on)
    )
      throw new TitleHistoryError(
        400,
        'Resolve supplied winner identity, region and date (including birthdate) first.',
      );
    evidence.push({
      trainer_id: winner.trainer_id,
      region_id: winner.region_id,
      on_date: winner.won_on,
      description: `Author-reviewed winner: ${winner.source_ref} (not persisted)`,
      winner: 1,
    });
  }
  const activeReigns: Array<
    TitleScopeKey & { trainer_id: number; reason: string; uncertain: boolean }
  > = title.reigns
    .filter(
      (reign) =>
        reign.starts_on <= input.as_of && (reign.ends_on === null || reign.ends_on > input.as_of),
    )
    .map((reign) => ({
      ...title.scopes.find((scope) => scope.id === reign.scope_id)!,
      trainer_id: reign.trainer_id,
      reason: 'Exact saved reign at lookup date',
      uncertain: false,
    }));
  for (const scope of history?.scopes ?? []) {
    if (
      scope.kind !== 'grand_champion' &&
      !title.regions.some((region) => region.id === scope.region_id)
    )
      continue;
    const savedScope = title.scopes.find(
      (entry) => entry.kind === scope.kind && entry.region_id === scope.region_id,
    );
    if (savedScope?.history_adopted) continue;
    for (const reign of scope.reigns) {
      const trainer = trainers.get(reign.trainer_id ?? 0),
        presence = reignPresence(reign, input.as_of);
      if (!trainer || trainer.name !== reign.trainer_name || !presence) continue;
      // Exact rows refined from this source take precedence over their provisional counterpart.
      if (
        title.reigns.some(
          (saved) =>
            saved.scope_id === savedScope?.id &&
            (saved.id === reign.id ||
              (reign.source_ref !== null && saved.source_ref === reign.source_ref)),
        )
      )
        continue;
      activeReigns.push({
        kind: scope.kind,
        region_id: scope.region_id,
        trainer_id: trainer.id,
        uncertain: presence === 'ambiguous',
        reason:
          presence === 'ambiguous'
            ? 'Year-only transition: membership needs author confirmation'
            : presence === 'exact'
              ? 'Exact dates in saved unfinished history (not adopted)'
              : 'Year-range membership from saved unfinished history',
      });
    }
  }
  const atScope = (kind: string, regionId: number | null) =>
    activeReigns.filter((reign) => reign.kind === kind && reign.region_id === regionId);
  const incumbentIds = input.scope
    ? atScope(input.scope.kind, input.scope.region_id).map((reign) => reign.trainer_id)
    : [];
  if (input.scope && !incumbentIds.length)
    warnings.push(
      'No historical incumbent evidence at this scope/date. Save the imported year-level history or resolve its held identities first; current titles were not projected backwards.',
    );
  if (activeReigns.some((reign) => reign.uncertain))
    warnings.push(
      'Year-only transition boundaries are ambiguous: possible membership is not an exact dated reign. Confirm the participant before using it.',
    );
  if (
    evidence.some((row) => row.winner === 1 && winTiming(row.on_date, input.as_of) === 'same-month')
  )
    warnings.push(
      'Same-month winner: the source does not establish whether the win preceded this tour. Confirm the ordering; no exact win day was invented.',
    );
  warnings.push(
    'A prior win establishes winner evidence, not an automatic tour entitlement. Expiry/reuse and performance-based qualification are not computed.',
  );
  if (!evidence.some((row) => row.winner === 1))
    warnings.push(
      'No recorded/reviewed conference-winner context available at this date. Source winners are not automatically imported.',
    );
  const candidate = (trainerId: number, reasons: string[], uncertain = false): TourCandidate => {
    const trainer = trainers.get(trainerId)!;
    const birth = trainer.birthdate && isTitleDate(trainer.birthdate) ? trainer.birthdate : null;
    const age = birth
      ? Number(input.as_of.slice(0, 4)) -
        Number(birth.slice(0, 4)) -
        Number(input.as_of.slice(5) < birth.slice(5))
      : null;
    return { id: trainer.id, name: trainer.name, age, reasons, uncertain };
  };
  const yearAgo = new Date(`${input.as_of}T00:00:00Z`);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const regionId = input.scope?.region_id ?? input.region_id;
  const evidenceByTrainer = new Map<number, TourParticipation[]>();
  for (const row of evidence) {
    if (
      winTiming(row.on_date, input.as_of) &&
      (input.scope?.kind === 'grand_champion' || row.region_id === regionId)
    )
      evidenceByTrainer.set(row.trainer_id, [
        ...(evidenceByTrainer.get(row.trainer_id) ?? []),
        row,
      ]);
  }
  const ranked = title.trainers
    .flatMap((trainer) => {
      if (
        trainer.id === input.incumbent_id ||
        incumbentIds.includes(trainer.id) ||
        (trainer.birthdate && isTitleDate(trainer.birthdate) && trainer.birthdate > input.as_of)
      )
        return [];
      const reasons: string[] = [];
      let priority = 0;
      const relevant = activeReigns.filter(
        (reign) =>
          reign.trainer_id === trainer.id &&
          (input.scope?.kind === 'grand_champion'
            ? reign.kind === 'champion'
            : reign.region_id === regionId && (!input.scope || reign.kind === 'elite_four')),
      );
      const records = evidenceByTrainer.get(trainer.id) ?? [];
      const wins = records.filter((row) => row.winner === 1);
      if (input.scope?.kind === 'elite_four' && !wins.length) return [];
      if (
        (input.scope?.kind === 'champion' || input.scope?.kind === 'grand_champion') &&
        !relevant.length
      )
        return [];
      if (relevant.length) {
        reasons.push(...relevant.map((reign) => reign.reason));
        priority += 4;
      }
      for (const row of input.scope?.kind === 'elite_four' ? wins : records) {
        reasons.push(
          `${row.description} · ${row.on_date}${row.on_date.length === 7 ? ' (month only)' : ''}`,
        );
        if (row.winner && row.on_date.slice(0, 7) >= yearAgo.toISOString().slice(0, 7))
          priority += 3;
      }
      const prior = state.tours.find(
        (tour) =>
          tour.status === 'completed' &&
          tour.ends_on !== null &&
          tour.ends_on <= input.as_of &&
          (input.scope?.kind === 'grand_champion' || tour.host_region_id === regionId) &&
          [tour.trainer_a_id, tour.trainer_b_id].includes(trainer.id),
      );
      if (prior) reasons.push(`Saved tour #${prior.id} by ${prior.ends_on}`);
      if (!reasons.length) return [];
      const uncertain =
        input.scope?.kind === 'elite_four'
          ? !wins.some((row) => winTiming(row.on_date, input.as_of) === 'known')
          : relevant.length > 0 && relevant.every((reign) => reign.uncertain);
      return [
        {
          candidate: candidate(trainer.id, [...new Set(reasons)], uncertain),
          priority,
          draw: random(),
        },
      ];
    })
    .sort((a, b) => b.priority - a.priority || a.draw - b.draw || a.candidate.id - b.candidate.id);
  return {
    incumbents: [...new Set(incumbentIds)]
      .filter((id) => trainers.has(id))
      .map((id) => {
        const rows = atScope(input.scope!.kind, input.scope!.region_id).filter(
          (reign) => reign.trainer_id === id,
        );
        return candidate(
          id,
          [...new Set(rows.map((reign) => reign.reason))],
          rows.every((reign) => reign.uncertain),
        );
      }),
    candidates: ranked
      .slice((input.page - 1) * input.pageSize, input.page * input.pageSize)
      .map((row) => row.candidate),
    total: ranked.length,
    warnings,
  };
}

export function proposeTourMatchups(
  selected: sqlite3.Database,
  value: unknown,
): Promise<TourMatchupPage> {
  const input = inputSchema.parse(value);
  return withTitleConnection(selected, false, async (database) => {
    const state = await readTourState(database, input.tourId);
    if (input.saveKey !== state.title.saveKey || input.snapshot !== state.snapshot)
      throw new TitleHistoryError(
        409,
        'Tour context changed; refresh before requesting suggestions.',
      );
    const saved = await readSavedTitleDraft(database, state.title.saveKey);
    if (input.historyRevision !== undefined && input.historyRevision !== (saved?.revision ?? 0))
      throw new TitleHistoryError(
        409,
        'Unfinished history changed. Refresh its saved version and run lookup again.',
      );
    return buildTourMatchupPage(
      state,
      input,
      await readParticipation(database, input.as_of),
      seededRandom(input.seed),
      saved?.history.draft ?? null,
    );
  });
}
