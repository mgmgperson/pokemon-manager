import { seededRandom } from '../../../generators/locationPopulationGenerator';
import type { TitleScopeKey } from '../title-history/title-history.types';
import { scopeKey } from '../title-history/title-history.validation';
import { challengerForm, readFormEvidence, type FormEvidence, type Standing } from './tour-challenger-form';
import { ageOn, buildTourMatchupPage, type TourCandidate, type TourParticipation } from './tour-matchups';
import type { TourState } from './tour.repository';

// Challengers for one seat and year, as short lines for the batch screen.

export interface BatchChoice {
  id: number;
  name: string;
  /** Age, rank and why they fit, such as `28 · #18 (2032) · won here Jul 2021`. */
  reason: string;
  standing: Standing;
  recent_winner: boolean;
  /** Known or estimated world rank; lower is better. */
  rank: number;
  age: number | null;
}

const CANDIDATE_POOL = 50;
/** Trainers whose record only starts later count as competing from this age. */
const COMPETING_AGE = 15;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function summary(
  candidate: Pick<TourCandidate, 'age' | 'rank' | 'standing' | 'last_win'>,
  scope: TitleScopeKey | null,
): string {
  const [winYear, winMonth] = (candidate.last_win ?? '').split('-');
  return [
    candidate.age === null ? null : `age ${candidate.age}`,
    candidate.rank ?? null,
    candidate.standing === 'seated' ? 'already holds a title' : null,
    winMonth && scope?.region_id ? `won here ${MONTHS[Number(winMonth) - 1]} ${winYear}` : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

const yearEnd = (state: TourState, year: number): string =>
  `${year}-12-31` < state.title.gameDate ? `${year}-12-31` : state.title.gameDate;

const evidenceByState = new WeakMap<TourState, Map<string, FormEvidence>>();
/** Form evidence for a date, read once per loaded state: a run of years asks for it many times. */
function formEvidence(state: TourState, participation: readonly TourParticipation[], asOf: string): FormEvidence {
  const byDate = evidenceByState.get(state) ?? new Map<string, FormEvidence>();
  evidenceByState.set(state, byDate);
  const evidence = byDate.get(asOf) ?? readFormEvidence(state, participation, asOf);
  byDate.set(asOf, evidence);
  return evidence;
}

/** Best first; trainers who look retired by then are left out. */
export function seatSuggestions(
  state: TourState,
  scope: TitleScopeKey,
  year: number,
  participation: readonly TourParticipation[],
): BatchChoice[] {
  const seed = `challengers:${year}:${scopeKey(scope)}`;
  const page = buildTourMatchupPage(
    state,
    {
      saveKey: state.title.saveKey,
      snapshot: state.snapshot,
      tourId: null,
      as_of: yearEnd(state, year),
      region_id: scope.region_id ?? state.title.regions[0].id,
      scope,
      incumbent_id: null,
      seed,
      page: 1,
      pageSize: CANDIDATE_POOL,
      reviewed_winners: [],
      confirmWinnerContext: false,
    },
    participation,
    seededRandom(seed),
  );
  return page.candidates
    .map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      reason: summary(candidate, scope),
      standing: candidate.standing ?? 'available',
      recent_winner: scope.kind === 'elite_four' && candidate.recent_winner === true,
      rank: candidate.world_rank ?? Infinity,
      age: candidate.age,
    }))
    .filter((choice) => choice.standing !== 'retired' || choice.recent_winner);
}

/** One trainer as a challenger that year, whatever seats they hold. */
export function challengerChoice(
  state: TourState,
  participation: readonly TourParticipation[],
  trainerId: number,
  year: number,
): BatchChoice {
  const asOf = yearEnd(state, year);
  const trainer = state.title.trainers.find((entry) => entry.id === trainerId);
  if (!trainer) throw new Error(`Trainer #${String(trainerId)} is missing`);
  const records = participation.filter((row) => row.trainer_id === trainerId && row.on_date <= asOf);
  const form = challengerForm(formEvidence(state, participation, asOf), trainer, records);
  const age = ageOn(trainer, asOf);
  const reason = summary({ age, rank: form.label, standing: 'available' }, null);
  return { id: trainer.id, name: trainer.name, reason, standing: form.standing, recent_winner: false, rank: form.rank, age };
}

/** Everyone competing that year with a rank, title or conference result to their name, best first. */
export function validChallengers(
  state: TourState,
  year: number,
  participation: readonly TourParticipation[],
): BatchChoice[] {
  const asOf = yearEnd(state, year);
  const past = participation.filter((row) => row.on_date <= asOf);
  const evidence = readFormEvidence(state, participation, asOf);
  const records = Map.groupBy(past, (row) => row.trainer_id);
  return state.title.trainers
    .flatMap((trainer) => {
      const form = challengerForm(evidence, trainer, records.get(trainer.id) ?? []);
      const age = ageOn(trainer, asOf);
      const competing = form.firstSeen <= year || (Number.isFinite(form.firstSeen) && (age ?? 0) >= COMPETING_AGE);
      if (!competing || form.standing === 'retired' || (age !== null && age < 0)) return [];
      const reason = summary({ age, rank: form.label, standing: form.standing }, null);
      return [
        { choice: { id: trainer.id, name: trainer.name, reason, standing: form.standing, recent_winner: false, rank: form.rank, age } },
      ];
    })
    .sort((a, b) => a.choice.rank - b.choice.rank || a.choice.name.localeCompare(b.choice.name))
    .map((entry) => entry.choice);
}
