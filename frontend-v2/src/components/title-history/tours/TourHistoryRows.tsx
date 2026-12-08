import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import {
  fetchSavedTitleDraft,
  fetchTitleScope,
  knownOr,
  mergeReignRows,
  scopeKey,
  scopeLabel,
  titleError,
  type ReignDraft,
  type ScopeDraft,
} from '../titleHistoryData';
import { useTask } from '../common/useTask';
import type { TourContext, TourDraft, TourMetadata } from './tourData';

interface Props {
  context: TourContext;
  draft: TourDraft;
  disabled: boolean;
  onUse: (draft: TourDraft) => void;
  onBusy: (working: boolean) => void;
}

const rowKey = (scope: ScopeDraft, key: string): string => `${scopeKey(scope)}:${key}`;
const yearOr = (year: number | undefined): string => (year ? String(year) : 'unknown');

/** The contested title, plus the titles a tour result can move along with it. */
function affectsScope(scope: ScopeDraft, tour: TourMetadata): boolean {
  const contested = tour.contested_scope;
  if (!contested) return false;
  if (scopeKey(scope) === scopeKey(contested)) return true;
  if (contested.kind === 'champion')
    return scope.kind === 'elite_four' && scope.region_id === contested.region_id;
  return (
    contested.kind === 'grand_champion' &&
    scope.kind === 'champion' &&
    tour.winner_id === tour.trainer_b_id
  );
}

/** Whether a participant's reign could overlap the tour, judging by whatever dates are known. */
function overlapsTour(row: ReignDraft, tour: TourMetadata): boolean {
  const lastDay = tour.ends_on ?? tour.starts_on;
  const startsBy = !row.starts_year || row.starts_year <= Number(lastDay.slice(0, 4));
  const endsAfter =
    row.ends_on === null || !row.ends_year || row.ends_year >= Number(tour.starts_on.slice(0, 4));
  const startDayOk = !row.starts_on || row.starts_on <= lastDay;
  const endDayOk = !row.ends_on || row.ends_on > tour.starts_on;
  return startsBy && endsAfter && startDayOk && endDayOk;
}

function reignSpan(scope: ScopeDraft, row: ReignDraft): string {
  const start = knownOr(row.starts_on, yearOr(row.starts_year));
  const end = row.ends_on === null ? 'ongoing' : knownOr(row.ends_on, yearOr(row.ends_year));
  return `${scopeLabel(scope)} · ${row.trainer_name} · ${start} → ${end}`;
}

/** Adds the chosen rows to the draft's reigns, each merged into its current saved scope. */
async function attachRows(
  context: TourContext,
  draft: TourDraft,
  scopes: readonly ScopeDraft[],
  selected: readonly string[],
): Promise<TourDraft> {
  const mergedScopes = [...(draft.reigns?.scopes ?? [])];
  for (const scope of scopes) {
    const rows = scope.reigns.filter((row) => selected.includes(rowKey(scope, row.key)));
    if (!rows.length) continue;
    const loaded = await fetchTitleScope(scope);
    if (loaded.saveKey !== context.saveKey || loaded.snapshot !== context.titleSnapshot)
      throw new Error('Title context changed. Refresh before attaching rows.');
    const index = mergedScopes.findIndex((entry) => scopeKey(entry) === scopeKey(scope));
    const canonical = index < 0 ? loaded.scope : mergedScopes[index];
    const merged = { ...canonical, reigns: mergeReignRows(canonical.reigns, rows, true) };
    if (index < 0) mergedScopes.push(merged);
    else mergedScopes[index] = merged;
  }
  return {
    ...draft,
    reigns: {
      version: 1,
      saveKey: context.saveKey,
      snapshot: context.titleSnapshot,
      scopes: mergedScopes,
    },
  };
}

export default function TourHistoryRows({
  context,
  draft,
  disabled,
  onUse,
  onBusy,
}: Readonly<Props>): React.JSX.Element {
  const history = useQuery({
    queryKey: ['title-history-draft', context.saveKey],
    queryFn: fetchSavedTitleDraft,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [showEarlier, setShowEarlier] = useState(false);
  const task = useTask(onBusy);
  const tour = draft.record.tour;
  const scopes =
    history.data?.history.draft.scopes.filter((scope) => affectsScope(scope, tour)) ?? [];
  const busy = disabled || task.working;
  const toggle = (key: string, checked: boolean): void =>
    setSelected((previous) =>
      checked ? [...previous, key] : previous.filter((entry) => entry !== key),
    );
  const visible = (row: ReignDraft): boolean =>
    (row.trainer_id === tour.trainer_a_id || row.trainer_id === tour.trainer_b_id) &&
    (showEarlier || overlapsTour(row, tour));
  const attach = (): Promise<void> =>
    task.run(async () => {
      onUse(await attachRows(context, draft, scopes, selected));
      setSelected([]);
    });
  return (
    <Stack spacing={1}>
      <Typography variant="body2">
        Choose only the reigns affected by this tour. Earlier stints are hidden initially; saved
        history is retained. Exact dates are needed only when finalizing these records.
      </Typography>
      {history.error && <Alert severity="error">{titleError(history.error)}</Alert>}
      {history.isPending && (
        <Typography role="status">Loading saved unfinished history…</Typography>
      )}
      {task.failure && <Alert severity="error">{task.failure}</Alert>}
      <details>
        <summary>Choose affected source reigns</summary>
        <Stack>
          <FormControlLabel
            label="Show earlier reigns too"
            control={
              <Checkbox
                checked={showEarlier}
                onChange={(_, checked) => setShowEarlier(checked)}
                disabled={busy}
              />
            }
          />
          {scopes.flatMap((scope) =>
            scope.reigns
              .filter(visible)
              .map((row) => (
                <FormControlLabel
                  key={rowKey(scope, row.key)}
                  label={reignSpan(scope, row)}
                  control={
                    <Checkbox
                      disabled={busy}
                      checked={selected.includes(rowKey(scope, row.key))}
                      onChange={(_, checked) => toggle(rowKey(scope, row.key), checked)}
                    />
                  }
                />
              )),
          )}
          {!history.isPending && !history.error && !scopes.length && (
            <Typography>
              No saved unfinished history for this title. Save it in Reigns first.
            </Typography>
          )}
        </Stack>
      </details>
      <Button disabled={busy || !selected.length} onClick={() => void attach()}>
        {task.working ? 'Attaching…' : 'Attach selected source rows'}
      </Button>
    </Stack>
  );
}
