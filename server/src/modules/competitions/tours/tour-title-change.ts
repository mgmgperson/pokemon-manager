import { randomUUID } from 'node:crypto';
import { scopeKey } from '../title-history/title-history.repository';
import { reignPresence, reignYears } from '../title-history/title-history.years';
import { isTitleDate, TitleHistoryError } from '../title-history/title-history.validation';
import type { ReignDraft, ScopeDraft, TitleScopeKey } from '../title-history/title-history.types';
import type { TourState } from './tour.repository';
import type { TourDraft } from './tour.types';

export function prepareTourTitleChange(
  state: TourState,
  draft: TourDraft,
  championRegionId?: number | null,
): TourDraft {
  const tour = draft.record.tour,
    contested = tour.contested_scope;
  if (
    tour.purpose !== 'title' ||
    !contested ||
    tour.winner_id !== tour.trainer_b_id ||
    !tour.ends_on ||
    !isTitleDate(tour.ends_on)
  ) {
    throw new TitleHistoryError(
      400,
      'Choose a completed title tour won by the challenger. Defenses do not need a title transfer.',
    );
  }
  const date = tour.ends_on;
  const scopes: ScopeDraft[] = [],
    links: TourDraft['reign_links'] = [];
  function sourceRows(scope: TitleScopeKey): ReignDraft[] {
    const canonical = state.title.scopes.find((entry) => scopeKey(entry) === scopeKey(scope));
    const rows = state.title.reigns
      .filter((row) => row.scope_id === canonical?.id)
      .map((row) => ({
        ...row,
        key: `reign-${row.id}`,
        trainer_name:
          state.title.trainers.find((trainer) => trainer.id === row.trainer_id)?.name ?? '',
      }));
    const sources = [
      ...rows,
      ...(state.history?.history.draft.scopes.find((entry) => scopeKey(entry) === scopeKey(scope))
        ?.reigns ?? []),
    ];
    return sources.filter(
      (row, index) =>
        !sources
          .slice(index + 1)
          .some(
            (other) =>
              (row.id !== null && row.id === other.id) ||
              (row.source_ref !== null && row.source_ref === other.source_ref),
          ),
    );
  }
  function boundary(scope: TitleScopeKey, trainerId: number, role: 'ending' | 'acquisition'): void {
    const attached =
      draft.reigns?.scopes.find((entry) => scopeKey(entry) === scopeKey(scope))?.reigns ?? [];
    const candidates = (rows: ReignDraft[]): ReignDraft[] =>
      rows.filter(
        (row) =>
          row.trainer_id === trainerId &&
          (role === 'ending'
            ? reignPresence(row, tour.starts_on) !== null
            : row.starts_on === date),
      );
    const chosen = candidates(attached).length
      ? candidates(attached)
      : candidates(sourceRows(scope));
    if (chosen.length > 1)
      throw new TitleHistoryError(
        409,
        `More than one possible reign for trainer #${trainerId}. Attach the intended source row in the advanced editor first.`,
      );
    const row: ReignDraft = chosen[0]
      ? structuredClone(chosen[0])
      : {
          key: randomUUID(),
          id: null,
          trainer_id: trainerId,
          trainer_name:
            state.title.trainers.find((trainer) => trainer.id === trainerId)?.name ?? '',
          starts_on: '',
          ends_on: null,
          source_ref: `Tour title change: ${scopeKey(scope)} ${tour.trainer_a_id}→${tour.trainer_b_id} on ${date}`,
          notes: null,
        };
    const canonical = state.title.reigns.find(
      (entry) =>
        entry.id === row.id ||
        (row.source_ref !== null &&
          entry.source_ref === row.source_ref &&
          entry.trainer_id === trainerId),
    );
    if (canonical) {
      row.id = canonical.id;
      row.starts_on ||= canonical.starts_on;
    }
    Object.assign(row, reignYears(row));
    if (role === 'ending') {
      row.ends_on = date;
      row.ends_year = Number(date.slice(0, 4));
    } else {
      row.starts_on = date;
      row.starts_year = Number(date.slice(0, 4));
    }
    let target = scopes.find((entry) => scopeKey(entry) === scopeKey(scope));
    if (!target) {
      target = {
        ...scope,
        region_name:
          state.title.regions.find((region) => region.id === scope.region_id)?.name ?? 'Global',
        adopt: false,
        reigns: [],
      };
      scopes.push(target);
    }
    target.reigns.push(row);
    links.push({ scope, key: row.key, role });
  }
  boundary(contested, tour.trainer_a_id, 'ending');
  boundary(contested, tour.trainer_b_id, 'acquisition');
  if (contested.kind === 'champion') {
    const elite: TitleScopeKey = { kind: 'elite_four', region_id: contested.region_id };
    if (
      sourceRows(elite).some(
        (row) => row.trainer_id === tour.trainer_b_id && reignPresence(row, tour.starts_on),
      )
    )
      boundary(elite, tour.trainer_b_id, 'ending');
  }
  if (contested.kind === 'grand_champion') {
    if (!championRegionId || !state.title.regions.some((region) => region.id === championRegionId))
      throw new TitleHistoryError(
        400,
        'Choose the regional Champion title being exchanged; no region is assumed.',
      );
    const champion: TitleScopeKey = { kind: 'champion', region_id: championRegionId };
    boundary(champion, tour.trainer_b_id, 'ending');
    boundary(champion, tour.trainer_a_id, 'acquisition');
  }
  return {
    ...draft,
    reign_mode: 'unfinished',
    reigns: { version: 1, saveKey: state.title.saveKey, snapshot: state.title.snapshot, scopes },
    reign_links: links,
  };
}
