import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { scopeKey, titleError, type ReignDraft, type ScopeKey } from '../titleHistoryData';
import { proposeTourTitleChange, type TourContext, type TourDraft } from './tourData';

interface Props {
  context: TourContext;
  draft: TourDraft;
  disabled: boolean;
  onUse: (draft: TourDraft) => void;
  onBusy: (busy: boolean) => void;
  onEdit: (scope: ScopeKey, reign: ReignDraft) => void;
}
export default function TourTitleChange({
  context,
  draft,
  disabled,
  onUse,
  onBusy,
  onEdit,
}: Props): React.JSX.Element {
  const [regionId, setRegionId] = useState<number | null>(
    () => draft.reigns?.scopes.find((scope) => scope.kind === 'champion')?.region_id ?? null,
  );
  const preparing = useMutation({
    mutationFn: () => proposeTourTitleChange(draft, regionId),
    onSuccess: onUse,
    onSettled: () => onBusy(false),
  });
  const tour = draft.record.tour;
  const pending = draft.reign_mode === 'unfinished' && draft.reigns;
  const busy = disabled || preparing.isPending;
  return (
    <Stack spacing={2}>
      <Typography variant="h6" component="h3">
        Title change
      </Typography>
      <Typography variant="body2">
        Record who lost and gained the title on the tour’s final date. An older reign can keep its
        start year without inventing an exact day. Current league holders will not change.
      </Typography>
      {context.reignDraftsReady === false && (
        <Alert severity="warning">
          This save needs the backed-up tour-history schema upgrade before unfinished title changes
          can be saved.
        </Alert>
      )}
      {tour.contested_scope?.kind === 'grand_champion' && (
        <TextField
          select
          label="Regional Champion title being exchanged"
          value={regionId ?? ''}
          disabled={busy}
          onChange={(event) => setRegionId(Number(event.target.value) || null)}
        >
          <MenuItem value="">Choose explicitly</MenuItem>
          {context.regions.map((region) => (
            <MenuItem key={region.id} value={region.id}>
              {region.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Button
        variant="outlined"
        disabled={
          busy ||
          context.reignDraftsReady === false ||
          (tour.contested_scope?.kind === 'grand_champion' && regionId === null)
        }
        onClick={() => {
          if (
            draft.reigns &&
            !window.confirm(
              'Prepare a replacement title-transfer proposal? Tour results and the saved source history stay unchanged.',
            )
          )
            return;
          onBusy(true);
          preparing.mutate();
        }}
      >
        {preparing.isPending
          ? 'Preparing title change…'
          : pending
            ? 'Rebuild title transfer from final date'
            : 'Prepare title transfer (keep unknown dates)'}
      </Button>
      {preparing.error && (
        <Alert severity="error">{titleError(preparing.error)}. Your proposal was retained.</Alert>
      )}
      {pending && (
        <>
          <Alert severity="info">
            This transfer will be saved with the tour as unfinished history—not a finalized
            exact-date timeline. Review and save below; no link checkboxes are needed.
          </Alert>
          {pending.scopes.flatMap((scope) =>
            scope.reigns.map((reign) => {
              const links = draft.reign_links.filter(
                (link) => scopeKey(link.scope) === scopeKey(scope) && link.key === reign.key,
              );
              return (
                <Stack
                  key={`${scopeKey(scope)}:${reign.key}`}
                  direction="row"
                  gap={1}
                  flexWrap="wrap"
                  alignItems="center"
                >
                  <Typography>
                    {reign.trainer_name} · {scope.region_name}{' '}
                    {scope.kind === 'elite_four'
                      ? 'E4'
                      : scope.kind === 'champion'
                        ? 'Champion'
                        : 'Grand Champion'}{' '}
                    ·{' '}
                    {links.some((link) => link.role === 'ending')
                      ? `reign ends ${reign.ends_on || 'unknown'}; began ${reign.starts_on || (reign.starts_year ? `${reign.starts_year} (exact date unknown)` : 'unknown')}`
                      : `reign begins ${reign.starts_on || 'unknown'}`}
                  </Typography>
                  <Button disabled={busy} onClick={() => onEdit(scope, reign)}>
                    Edit known dates
                  </Button>
                </Stack>
              );
            }),
          )}
          <Button
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Remove this proposed title change? Only the tour results will be saved; existing saved history stays unchanged until review/confirmation.',
                )
              )
                onUse({ ...draft, reigns: null, reign_links: [], reign_mode: undefined });
            }}
          >
            Save tour results only instead
          </Button>
        </>
      )}
    </Stack>
  );
}
