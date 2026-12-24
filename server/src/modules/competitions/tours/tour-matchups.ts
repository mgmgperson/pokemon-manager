import { RequestError } from '../../../infrastructure/http/request-error';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { savedScope } from '../title-history/title-history.lookup';
import type { TitleScopeKey, TitleState, TitleTrainer } from '../title-history/title-history.types';
import {
  isTitleDate,
  positiveIdSchema,
  scopeKey,
  titleScopeKeySchema,
  type ReignDraft,
  type ScopeDraft,
} from '../title-history/title-history.validation';
import { reignPresence, type ReignPresence } from '../title-history/title-history.years';
import { challengerForm, readFormEvidence, type FormEvidence, type Standing } from './tour-challenger-form';
import { readTourState, type TourState } from './tour.repository';
import { validHistoryDate, winTiming } from './tour-history-dates';

const id = positiveIdSchema;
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
  scope: titleScopeKeySchema.nullable(),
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
  /** World rank around the lookup date, such as `#18 (2032)` or `est. #60`. */
  rank?: string;
  /** The rank as a number; lower is better. */
  world_rank?: number;
  standing?: Standing;
  /** Month of the latest conference win in the contested region. */
  last_win?: string | null;
  /** Won one of the region's conferences in the past year. */
  recent_winner?: boolean;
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

interface ActiveReign extends TitleScopeKey {
  trainer_id: number;
  reason: string;
  uncertain: boolean;
}

interface MatchupLookup {
  state: TourState;
  input: TourMatchupInput;
  trainers: Map<number, TitleTrainer>;
  activeReigns: ActiveReign[];
  evidence: TourParticipation[];
  form: FormEvidence;
  incumbentIds: number[];
  regionId: number;
  /** Wins in or after this month count as recent. */
  recentMonth: string;
}

function monthYearBefore(date: string): string {
  const yearAgo = new Date(`${date}T00:00:00Z`);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  return yearAgo.toISOString().slice(0, 7);
}

const BASE_WARNINGS = [
  'Suggestions are plausibility signals, not formal qualifiers. Ranks marked est. are guesses from other years, titles and wins; they are never saved. No trainer, winner, tour or title is written.',
  'Trainers who look retired by the lookup date, or who already hold another seat, are listed last. Unknown birthdates remain unknown.',
];
const PRESENCE_REASONS: Record<ReignPresence, string> = {
  ambiguous: 'Year-only transition: membership needs author confirmation',
  exact: 'Exact dates in saved unfinished history (not adopted)',
  'year-range': 'Year-range membership from saved unfinished history',
};

const knownBirthdate = (trainer: TitleTrainer): string | null =>
  trainer.birthdate && isTitleDate(trainer.birthdate) ? trainer.birthdate : null;

export function ageOn(trainer: TitleTrainer, date: string): number | null {
  const birth = knownBirthdate(trainer);
  return birth
    ? Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(date.slice(5) < birth.slice(5))
    : null;
}

const hasRegion = (title: TitleState, regionId: number | null): boolean =>
  title.regions.some((region) => region.id === regionId);

export function readParticipation(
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

function validateLookup(title: TitleState, input: TourMatchupInput): void {
  const { scope } = input;
  if (input.as_of > title.gameDate)
    throw new RequestError(400, 'Suggestion date is after the save clock.');
  if (!hasRegion(title, input.region_id)) throw new RequestError(400, 'Unknown host region.');
  const global = scope?.kind === 'grand_champion';
  if (
    scope &&
    (global !== (scope.region_id === null) ||
      (scope.region_id !== null && !hasRegion(title, scope.region_id)))
  ) {
    throw new RequestError(400, 'Unknown contested title scope.');
  }
  if (
    input.incumbent_id !== null &&
    !title.trainers.some((trainer) => trainer.id === input.incumbent_id)
  ) {
    throw new RequestError(400, 'Unknown participant A.');
  }
  if (input.reviewed_winners.length && !input.confirmWinnerContext) {
    throw new RequestError(400, 'Confirm the supplied winner context before using it.');
  }
}

function reviewedWinnerEvidence(
  title: TitleState,
  input: TourMatchupInput,
  trainers: Map<number, TitleTrainer>,
): TourParticipation[] {
  return input.reviewed_winners.map((winner) => {
    const trainer = trainers.get(winner.trainer_id);
    const birthdate = trainer ? knownBirthdate(trainer) : null;
    const bornAfterWin =
      birthdate !== null && birthdate.slice(0, winner.won_on.length) > winner.won_on;
    if (
      !trainer ||
      !hasRegion(title, winner.region_id) ||
      !winTiming(winner.won_on, input.as_of) ||
      bornAfterWin
    ) {
      throw new RequestError(
        400,
        'Resolve supplied winner identity, region and date (including birthdate) first.',
      );
    }
    return {
      trainer_id: winner.trainer_id,
      region_id: winner.region_id,
      on_date: winner.won_on,
      description: `Author-reviewed winner: ${winner.source_ref} (not persisted)`,
      winner: 1,
    };
  });
}

function savedActiveReigns(title: TitleState, asOf: string): ActiveReign[] {
  return title.reigns
    .filter((reign) => reign.starts_on <= asOf && (reign.ends_on === null || reign.ends_on > asOf))
    .flatMap((reign) => {
      const scope = title.scopes.find((entry) => entry.id === reign.scope_id);
      if (!scope) return [];
      return [
        {
          ...scope,
          trainer_id: reign.trainer_id,
          reason: 'Exact saved reign at lookup date',
          uncertain: false,
        },
      ];
    });
}

/** Unfinished-history reigns, except where an exact saved row refined from the same source exists. */
function unfinishedActiveReigns(
  title: TitleState,
  scope: ScopeDraft,
  asOf: string,
  trainers: Map<number, TitleTrainer>,
): ActiveReign[] {
  if (scope.kind !== 'grand_champion' && !hasRegion(title, scope.region_id)) return [];
  const saved = savedScope(title, scope);
  if (saved?.history_adopted) return [];
  const refined = (reign: ReignDraft): boolean =>
    title.reigns.some(
      (row) =>
        row.scope_id === saved?.id &&
        (row.id === reign.id || (reign.source_ref !== null && row.source_ref === reign.source_ref)),
    );
  return scope.reigns.flatMap((reign) => {
    const trainer = trainers.get(reign.trainer_id ?? 0);
    const presence = reignPresence(reign, asOf);
    if (trainer?.name !== reign.trainer_name || !presence || refined(reign)) return [];
    return [
      {
        kind: scope.kind,
        region_id: scope.region_id,
        trainer_id: trainer.id,
        uncertain: presence === 'ambiguous',
        reason: PRESENCE_REASONS[presence],
      },
    ];
  });
}

const reignsAt = (lookup: MatchupLookup, scope: TitleScopeKey): ActiveReign[] =>
  lookup.activeReigns.filter((reign) => scopeKey(reign) === scopeKey(scope));

function lookupWarnings(lookup: MatchupLookup): string[] {
  const { input, evidence } = lookup;
  const warnings = [...BASE_WARNINGS];
  if (input.scope && !lookup.incumbentIds.length) {
    warnings.push(
      'No historical incumbent evidence at this scope/date. Save the imported year-level history or resolve its held identities first; current titles were not projected backwards.',
    );
  }
  if (lookup.activeReigns.some((reign) => reign.uncertain)) {
    warnings.push(
      'Year-only transition boundaries are ambiguous: possible membership is not an exact dated reign. Confirm the participant before using it.',
    );
  }
  if (
    evidence.some((row) => row.winner === 1 && winTiming(row.on_date, input.as_of) === 'same-month')
  ) {
    warnings.push(
      'Same-month winner: the source does not establish whether the win preceded this tour. Confirm the ordering; no exact win day was invented.',
    );
  }
  warnings.push(
    'A prior win establishes winner evidence, not an automatic tour entitlement. Expiry/reuse and performance-based qualification are not computed.',
  );
  if (!evidence.some((row) => row.winner === 1)) {
    warnings.push(
      'No recorded/reviewed conference-winner context available at this date. Source winners are not automatically imported.',
    );
  }
  return warnings;
}

function candidate(
  lookup: MatchupLookup,
  trainerId: number,
  reasons: string[],
  uncertain = false,
): TourCandidate {
  const asOf = lookup.input.as_of;
  const trainer = lookup.trainers.get(trainerId);
  if (!trainer) throw new Error(`Trainer #${trainerId} is missing`);
  return { id: trainer.id, name: trainer.name, age: ageOn(trainer, asOf), reasons, uncertain };
}

/** Reigns that make a trainer a plausible challenger for the contested scope. */
function relevantReigns(lookup: MatchupLookup, trainerId: number): ActiveReign[] {
  const { scope } = lookup.input;
  return lookup.activeReigns.filter((reign) => {
    if (reign.trainer_id !== trainerId) return false;
    if (scope?.kind === 'grand_champion') return reign.kind === 'champion';
    return reign.region_id === lookup.regionId && (!scope || reign.kind === 'elite_four');
  });
}

function priorTour(
  lookup: MatchupLookup,
  trainerId: number,
): TourState['tours'][number] | undefined {
  const { input, regionId } = lookup;
  return lookup.state.tours.find(
    (tour) =>
      tour.status === 'completed' &&
      tour.ends_on !== null &&
      tour.ends_on <= input.as_of &&
      (input.scope?.kind === 'grand_champion' || tour.host_region_id === regionId) &&
      [tour.trainer_a_id, tour.trainer_b_id].includes(trainerId),
  );
}

interface RankedCandidate {
  candidate: TourCandidate;
  priority: number;
  /** Known or estimated world rank; lower is better. */
  rank: number;
  draw: number;
}

const RECENT_WINNER_PRIORITY = 3;
const STANDING_PRIORITY: Record<Standing, number> = { available: 2, seated: 1, retired: 0 };

/** Whether a trainer can be suggested at all for the contested scope. */
function isEligible(
  lookup: MatchupLookup,
  trainer: TitleTrainer,
  relevant: readonly ActiveReign[],
  wins: readonly TourParticipation[],
): boolean {
  const { input } = lookup;
  const kind = input.scope?.kind;
  const birthdate = knownBirthdate(trainer);
  const excluded = trainer.id === input.incumbent_id || lookup.incumbentIds.includes(trainer.id);
  if (excluded || (birthdate !== null && birthdate > input.as_of)) return false;
  if (kind === 'elite_four') return wins.length > 0;
  if (kind === 'champion' || kind === 'grand_champion') return relevant.length > 0;
  return true;
}

function rankTrainer(
  lookup: MatchupLookup,
  trainer: TitleTrainer,
  records: readonly TourParticipation[],
  random: () => number,
): RankedCandidate[] {
  const { input } = lookup;
  const elite = input.scope?.kind === 'elite_four';
  const relevant = relevantReigns(lookup, trainer.id);
  const wins = records.filter((row) => row.winner === 1);
  if (!isEligible(lookup, trainer, relevant, wins)) return [];
  const reasons = relevant.map((reign) => reign.reason);
  for (const row of elite ? wins : records) {
    const monthOnly = row.on_date.length === 7 ? ' (month only)' : '';
    reasons.push(`${row.description} · ${row.on_date}${monthOnly}`);
  }
  const prior = priorTour(lookup, trainer.id);
  if (prior) reasons.push(`Saved tour #${prior.id} by ${prior.ends_on ?? ''}`);
  if (!reasons.length) return [];
  const uncertain = elite
    ? !wins.some((row) => winTiming(row.on_date, input.as_of) === 'known')
    : relevant.length > 0 && relevant.every((reign) => reign.uncertain);
  const form = challengerForm(lookup.form, trainer, records);
  const standing = elite ? form.standing : 'available';
  const winMonths = wins.map((row) => row.on_date.slice(0, 7)).sort((a, b) => b.localeCompare(a));
  const recentWinner = winMonths.some((month) => month >= lookup.recentMonth);
  const ranked = {
    candidate: {
      ...candidate(lookup, trainer.id, [`Rank ${form.label}`, ...new Set(reasons)], uncertain),
      rank: form.label,
      world_rank: form.rank,
      standing,
      last_win: winMonths.at(0) ?? null,
      recent_winner: recentWinner,
    },
    priority: elite && recentWinner ? RECENT_WINNER_PRIORITY : STANDING_PRIORITY[standing],
    rank: form.rank,
    draw: random(),
  };
  return [ranked];
}

function rankCandidates(lookup: MatchupLookup, random: () => number): RankedCandidate[] {
  const { input, regionId } = lookup;
  const evidenceByTrainer = new Map<number, TourParticipation[]>();
  for (const row of lookup.evidence) {
    if (!winTiming(row.on_date, input.as_of)) continue;
    if (input.scope?.kind !== 'grand_champion' && row.region_id !== regionId) continue;
    evidenceByTrainer.set(row.trainer_id, [...(evidenceByTrainer.get(row.trainer_id) ?? []), row]);
  }
  return lookup.state.title.trainers
    .flatMap((trainer) =>
      rankTrainer(lookup, trainer, evidenceByTrainer.get(trainer.id) ?? [], random),
    )
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        a.rank - b.rank ||
        a.draw - b.draw ||
        a.candidate.id - b.candidate.id,
    );
}

export function buildTourMatchupPage(
  state: TourState,
  input: TourMatchupInput,
  participation: readonly TourParticipation[],
  random: () => number,
): TourMatchupPage {
  const { title } = state;
  const history = state.history?.history.draft;
  const trainers = new Map(title.trainers.map((trainer) => [trainer.id, trainer]));
  validateLookup(title, input);
  const evidence = [...participation, ...reviewedWinnerEvidence(title, input, trainers)];
  const activeReigns = [
    ...savedActiveReigns(title, input.as_of),
    ...(history?.scopes ?? []).flatMap((scope) =>
      unfinishedActiveReigns(title, scope, input.as_of, trainers),
    ),
  ];
  const lookup: MatchupLookup = {
    state,
    input,
    trainers,
    activeReigns,
    evidence,
    form: readFormEvidence(state, evidence, input.as_of),
    incumbentIds: [],
    regionId: input.scope?.region_id ?? input.region_id,
    recentMonth: monthYearBefore(input.as_of),
  };
  const { scope } = input;
  lookup.incumbentIds = scope ? reignsAt(lookup, scope).map((reign) => reign.trainer_id) : [];
  const warnings = lookupWarnings(lookup);
  const ranked = rankCandidates(lookup, random);
  const incumbents = scope
    ? [...new Set(lookup.incumbentIds)]
        .filter((trainerId) => trainers.has(trainerId))
        .map((trainerId) => {
          const rows = reignsAt(lookup, scope).filter((reign) => reign.trainer_id === trainerId);
          return candidate(
            lookup,
            trainerId,
            [...new Set(rows.map((reign) => reign.reason))],
            rows.every((reign) => reign.uncertain),
          );
        })
    : [];
  return {
    incumbents,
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
  return withSaveConnection(selected, false, async (database) => {
    const state = await readTourState(database, input.tourId);
    if (input.saveKey !== state.title.saveKey || input.snapshot !== state.snapshot) {
      throw new RequestError(409, 'Tour context changed; refresh before requesting suggestions.');
    }
    if (
      input.historyRevision !== undefined &&
      input.historyRevision !== (state.history?.revision ?? 0)
    ) {
      throw new RequestError(
        409,
        'Unfinished history changed. Refresh its saved version and run lookup again.',
      );
    }
    const participation = await readParticipation(database, input.as_of);
    return buildTourMatchupPage(state, input, participation, seededRandom(input.seed));
  });
}
