import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import {
  fetchSavedTitleDraft,
  fetchTitleScope,
  scopeKey,
  scopeLabel,
  titleError,
  type ScopeDraft,
} from '../titleHistoryData';
import type { TourContext, TourDraft } from './tourData';

interface Props {
  context: TourContext;
  draft: TourDraft;
  disabled: boolean;
  onUse: (draft: TourDraft) => void;
  onBusy: (working: boolean) => void;
}

export default function TourHistoryRows({
  context,
  draft,
  disabled,
  onUse,
  onBusy,
}: Props): React.JSX.Element {
  const history = useQuery({
    queryKey: ['title-history-draft', context.saveKey],
    queryFn: fetchSavedTitleDraft,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [selected, setSelected] = useState<string[]>([]),
    [working, setWorking] = useState(false),
    [failure, setFailure] = useState('');
  const [showEarlier, setShowEarlier] = useState(false);
  const contested = draft.record.tour.contested_scope;
  const scopes =
    history.data?.history.draft.scopes.filter(
      (scope) =>
        contested &&
        (scopeKey(scope) === scopeKey(contested) ||
          (contested.kind === 'champion' &&
            scope.kind === 'elite_four' &&
            scope.region_id === contested.region_id) ||
          (contested.kind === 'grand_champion' &&
            scope.kind === 'champion' &&
            draft.record.tour.winner_id === draft.record.tour.trainer_b_id)),
    ) ?? [];
  const key = (scope: ScopeDraft, rowKey: string): string => `${scopeKey(scope)}:${rowKey}`;
  const busy = disabled || working;
  async function attach(): Promise<void> {
    setWorking(true);
    onBusy(true);
    setFailure('');
    try {
      const mergedScopes = [...(draft.reigns?.scopes ?? [])];
      for (const scope of scopes) {
        const rows = scope.reigns.filter((row) => selected.includes(key(scope, row.key)));
        if (!rows.length) continue;
        const loaded = await fetchTitleScope(scope);
        if (loaded.saveKey !== context.saveKey || loaded.snapshot !== context.titleSnapshot)
          throw new Error('Title context changed. Refresh before attaching rows.');
        const index = mergedScopes.findIndex((entry) => scopeKey(entry) === scopeKey(scope));
        const canonical = index < 0 ? loaded.scope : mergedScopes[index];
        const reigns = [...canonical.reigns];
        for (const row of rows) {
          const existing = reigns.findIndex(
            (entry) =>
              (row.id !== null && entry.id === row.id) ||
              (row.source_ref !== null && entry.source_ref === row.source_ref),
          );
          if (existing < 0) reigns.push(row);
          else reigns[existing] = { ...row, id: reigns[existing].id, key: reigns[existing].key };
        }
        const merged = { ...canonical, reigns };
        if (index < 0) mergedScopes.push(merged);
        else mergedScopes[index] = merged;
      }
      onUse({
        ...draft,
        reigns: {
          version: 1,
          saveKey: context.saveKey,
          snapshot: context.titleSnapshot,
          scopes: mergedScopes,
        },
      });
      setSelected([]);
    } catch (error) {
      setFailure(titleError(error));
    } finally {
      setWorking(false);
      onBusy(false);
    }
  }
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
      {failure && <Alert severity="error">{failure}</Alert>}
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
              .filter(
                (row) =>
                  (row.trainer_id === draft.record.tour.trainer_a_id ||
                    row.trainer_id === draft.record.tour.trainer_b_id) &&
                  (showEarlier ||
                    ((!row.starts_year ||
                      row.starts_year <=
                        Number(
                          (draft.record.tour.ends_on ?? draft.record.tour.starts_on).slice(0, 4),
                        )) &&
                      (row.ends_on === null ||
                        !row.ends_year ||
                        row.ends_year >= Number(draft.record.tour.starts_on.slice(0, 4))) &&
                      (!row.starts_on ||
                        row.starts_on <=
                          (draft.record.tour.ends_on ?? draft.record.tour.starts_on)) &&
                      (!row.ends_on || row.ends_on > draft.record.tour.starts_on))),
              )
              .map((row) => (
                <FormControlLabel
                  key={key(scope, row.key)}
                  label={`${scopeLabel(scope)} · ${row.trainer_name} · ${row.starts_on || row.starts_year || 'unknown'} → ${row.ends_on === null ? 'ongoing' : row.ends_on || row.ends_year || 'unknown'}`}
                  control={
                    <Checkbox
                      disabled={busy}
                      checked={selected.includes(key(scope, row.key))}
                      onChange={(_, checked) =>
                        setSelected((previous) =>
                          checked
                            ? [...previous, key(scope, row.key)]
                            : previous.filter((entry) => entry !== key(scope, row.key)),
                        )
                      }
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
        {working ? 'Attaching…' : 'Attach selected source rows'}
      </Button>
    </Stack>
  );
}
