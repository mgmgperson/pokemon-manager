import { RequestError } from '../../../infrastructure/http/request-error';
import { randomUUID } from 'node:crypto';
import { findTrainer, regionName, savedReigns, savedScope } from '../title-history/title-history.lookup';
import { reignAsDraft } from '../title-history/title-history.service';
import type { TitleScopeKey } from '../title-history/title-history.types';
import {
  isTitleDate,
  scopeKey,
  titleCapacity,
  type ReignDraft,
  type ScopeDraft,
} from '../title-history/title-history.validation';
import { reignPresence, reignYears } from '../title-history/title-history.years';
import type { TourState } from './tour.repository';
import { droppedInto, dropsInAndStays } from './tour-seat-moves';
import type { TourDraft, TourMetadata, TourReignLink } from './tour.validation';

type BoundaryRole = TourReignLink['role'];

interface TitleChange {
  state: TourState;
  draft: TourDraft;
  tour: TourMetadata;
  date: string;
  scopes: ScopeDraft[];
  links: TourReignLink[];
}

const sameScope = (scope: TitleScopeKey) => (entry: TitleScopeKey) =>
  scopeKey(entry) === scopeKey(scope);

const sameSource = (row: ReignDraft, other: ReignDraft): boolean =>
  (row.id !== null && row.id === other.id) ||
  (row.source_ref !== null && row.source_ref === other.source_ref);

/** Saved reigns, then the author's unfinished history; later duplicates win. */
export function sourceRows(state: Pick<TourState, 'title' | 'history'>, scope: TitleScopeKey): ReignDraft[] {
  const sources = [
    ...savedReigns(state.title, scope).map((reign) => reignAsDraft(state.title, reign)),
    ...(state.history?.history.draft.scopes.find(sameScope(scope))?.reigns ?? []),
  ];
  return sources.filter(
    (row, index) => !sources.slice(index + 1).some((other) => sameSource(row, other)),
  );
}

function chooseReign(
  change: TitleChange,
  scope: TitleScopeKey,
  trainerId: number,
  role: BoundaryRole,
): ReignDraft | undefined {
  const { tour, date } = change;
  const matches = (rows: readonly ReignDraft[]): ReignDraft[] =>
    rows.filter(
      (row) =>
        row.trainer_id === trainerId &&
        (role === 'ending' ? reignPresence(row, tour.starts_on) !== null : row.starts_on === date),
    );
  const attached = matches(change.draft.reigns?.scopes.find(sameScope(scope))?.reigns ?? []);
  const chosen = attached.length ? attached : matches(sourceRows(change.state, scope));
  if (chosen.length > 1) {
    throw new RequestError(
      409,
      `More than one possible reign for trainer #${trainerId}. Attach the intended source row in the advanced editor first.`,
    );
  }
  return chosen[0];
}

function newReign(change: TitleChange, scope: TitleScopeKey, trainerId: number): ReignDraft {
  const { tour, date } = change;
  return {
    key: randomUUID(),
    id: null,
    trainer_id: trainerId,
    trainer_name: findTrainer(change.state.title, trainerId)?.name ?? '',
    starts_on: '',
    ends_on: null,
    source_ref: `Tour title change: ${scopeKey(scope)} ${tour.trainer_a_id}→${tour.trainer_b_id} on ${date}`,
    notes: null,
  };
}

/** Records that a trainer's reign in `scope` ends or starts on the tour's final day. */
function addBoundary(
  change: TitleChange,
  scope: TitleScopeKey,
  trainerId: number,
  role: BoundaryRole,
): void {
  recordBoundary(change, scope, chooseReign(change, scope, trainerId, role) ?? newReign(change, scope, trainerId), role);
}

/** Dates one end of the reign on the tour's final day and links it to the tour. */
function recordBoundary(change: TitleChange, scope: TitleScopeKey, reign: ReignDraft, role: BoundaryRole): void {
  const row = structuredClone(reign);
  const saved = change.state.title.reigns.find(
    (entry) =>
      entry.id === row.id ||
      (row.source_ref !== null &&
        entry.source_ref === row.source_ref &&
        entry.trainer_id === row.trainer_id),
  );
  if (saved) {
    row.id = saved.id;
    row.starts_on ||= saved.starts_on;
  }
  Object.assign(row, reignYears(row));
  const year = Number(change.date.slice(0, 4));
  if (role === 'ending') Object.assign(row, { ends_on: change.date, ends_year: year });
  else Object.assign(row, { starts_on: change.date, starts_year: year });
  let target = change.scopes.find(sameScope(scope));
  if (!target) {
    target = {
      ...scope,
      region_name: regionName(change.state.title, scope.region_id),
      adopt: false,
      reigns: [],
    };
    change.scopes.push(target);
  }
  target.reigns.push(row);
  change.links.push({ scope, key: row.key, role });
}

/**
 * A beaten Champion takes the Elite Four seat the new Champion leaves, unless the history gives
 * that seat to someone else (the old Champion retired or moved on).
 */
function addChampionDrop(change: TitleChange, elite: TitleScopeKey, champions: readonly ReignDraft[]): void {
  const { trainer_a_id: beaten, trainer_b_id: promoted } = change.tour;
  const seat = sourceRows(change.state, elite);
  const known = seat.find(
    (row) =>
      row.trainer_id === beaten &&
      (isTitleDate(row.starts_on)
        ? row.starts_on === change.date
        : droppedInto(row, seat, champions, Number(change.date.slice(0, 4)))),
  );
  const others = seat.filter(
    (row) =>
      row.trainer_id !== beaten && row.trainer_id !== promoted && reignPresence(row, change.date) !== null,
  );
  if (known || others.length < titleCapacity('elite_four')) {
    recordBoundary(change, elite, known ?? newReign(change, elite, beaten), 'acquisition');
  }
}

/**
 * A Grand title change normally swaps regional Champion seats: the new Grand Champion leaves
 * theirs and the old one takes it. Without the swap the seat is only vacated.
 */
function addLinkedTitleBoundaries(
  change: TitleChange,
  contested: TitleScopeKey,
  championRegionId: number | null | undefined,
  championSwap: boolean,
): void {
  const { tour, state } = change;
  if (contested.kind === 'champion') {
    const elite: TitleScopeKey = { kind: 'elite_four', region_id: contested.region_id };
    const seat = sourceRows(state, elite);
    const champions = sourceRows(state, contested);
    const year = Number(tour.starts_on.slice(0, 4));
    const challengerWasElite = seat.some(
      (row) =>
        row.trainer_id === tour.trainer_b_id &&
        reignPresence(row, tour.starts_on) &&
        !dropsInAndStays(row, seat, champions, year),
    );
    if (challengerWasElite) {
      addBoundary(change, elite, tour.trainer_b_id, 'ending');
      addChampionDrop(change, elite, champions);
    }
  }
  if (contested.kind !== 'grand_champion') return;
  if (!championRegionId || !state.title.regions.some((region) => region.id === championRegionId)) {
    throw new RequestError(
      400,
      'Choose the regional Champion title being exchanged; no region is assumed.',
    );
  }
  const champion: TitleScopeKey = { kind: 'champion', region_id: championRegionId };
  addBoundary(change, champion, tour.trainer_b_id, 'ending');
  if (championSwap) addBoundary(change, champion, tour.trainer_a_id, 'acquisition');
}

/** The scope's whole saved timeline with the changed rows in place, as exact history is saved scope by scope. */
function completeTimeline(title: TourState['title'], scope: ScopeDraft): ScopeDraft {
  const untouched = savedReigns(title, scope)
    .filter((reign) => !scope.reigns.some((row) => row.id === reign.id))
    .map((reign) => reignAsDraft(title, reign));
  return { ...scope, adopt: savedScope(title, scope)?.history_adopted === 1, reigns: [...untouched, ...scope.reigns] };
}

/** Drafts the reign changes caused by a challenger winning a title tour. */
export function prepareTourTitleChange(
  state: TourState,
  draft: TourDraft,
  championRegionId?: number | null,
  championSwap = true,
): TourDraft {
  const tour = draft.record.tour;
  const contested = tour.contested_scope;
  const challengerWon = tour.purpose === 'title' && tour.winner_id === tour.trainer_b_id;
  if (!contested || !challengerWon || !tour.ends_on || !isTitleDate(tour.ends_on)) {
    throw new RequestError(
      400,
      'Choose a completed title tour won by the challenger. Defenses do not need a title transfer.',
    );
  }
  const change: TitleChange = { state, draft, tour, date: tour.ends_on, scopes: [], links: [] };
  addBoundary(change, contested, tour.trainer_a_id, 'ending');
  addBoundary(change, contested, tour.trainer_b_id, 'acquisition');
  addLinkedTitleBoundaries(change, contested, championRegionId, championSwap);
  // Reigns already saved with exact dates are corrected in place; otherwise unknown dates stay allowed.
  const exact = savedReigns(state.title, contested).length > 0;
  return {
    ...draft,
    reign_mode: exact ? 'finalize' : 'unfinished',
    reigns: {
      version: 1,
      saveKey: state.title.saveKey,
      snapshot: state.title.snapshot,
      scopes: exact ? change.scopes.map((scope) => completeTimeline(state.title, scope)) : change.scopes,
    },
    reign_links: change.links,
  };
}
