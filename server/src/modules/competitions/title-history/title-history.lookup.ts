import type {
  TitleReignRow,
  TitleScopeKey,
  TitleScopeRow,
  TitleState,
  TitleTrainer,
} from './title-history.types';
import { scopeKey } from './title-history.validation';

const sameScope =
  (scope: TitleScopeKey) =>
  (entry: TitleScopeKey): boolean =>
    scopeKey(entry) === scopeKey(scope);

/** Every title the save can hold: the Grand Champion, then each region's Champion and E4. */
export function availableTitleScopes(state: Pick<TitleState, 'regions'>): TitleScopeKey[] {
  return [
    { kind: 'grand_champion', region_id: null },
    ...state.regions.flatMap((region): TitleScopeKey[] => [
      { kind: 'champion', region_id: region.id },
      { kind: 'elite_four', region_id: region.id },
    ]),
  ];
}

export const isAvailableScope = (state: TitleState, scope: TitleScopeKey): boolean =>
  availableTitleScopes(state).some(sameScope(scope));

export const savedScope = (state: TitleState, scope: TitleScopeKey): TitleScopeRow | undefined =>
  state.scopes.find(sameScope(scope));

/** Saved reigns of a scope; none when the scope has no saved history. */
export function savedReigns(state: TitleState, scope: TitleScopeKey): TitleReignRow[] {
  const saved = savedScope(state, scope);
  return saved ? state.reigns.filter((reign) => reign.scope_id === saved.id) : [];
}

/** Trainer ids in the scope's current-title table, in table order. */
export const currentHolders = (state: TitleState, scope: TitleScopeKey): number[] =>
  state.current.filter(sameScope(scope)).map((entry) => entry.trainer_id);

/** Region name for a scope's region; titles without a known region are global. */
export const regionName = (state: Pick<TitleState, 'regions'>, regionId: number | null): string =>
  state.regions.find((region) => region.id === regionId)?.name ?? 'Global';

export const findTrainer = (state: TitleState, id: number | null): TitleTrainer | undefined =>
  state.trainers.find((trainer) => trainer.id === id);
