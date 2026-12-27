import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import {
  knownOr,
  scopeKey,
  titleError,
  type ReignDraft,
  type ScopeDraft,
  type ScopeKey,
  type TitleDraft,
} from '../titleHistoryData';
import {
  proposeTourTitleChange,
  type ReignLink,
  type TourContext,
  type TourDraft,
} from './tourData';

const SHORT_TITLES = {
  elite_four: 'E4',
  champion: 'Champion',
  grand_champion: 'Grand Champion',
} as const;

/** How one reign moves in the transfer: when it ends, or when it begins. */
function transferLine(scope: ScopeDraft, reign: ReignDraft, ending: boolean): string {
  const holder = `${reign.trainer_name} · ${scope.region_name} ${SHORT_TITLES[scope.kind]}`;
  if (!ending) return `${holder} · reign begins ${knownOr(reign.starts_on, 'unknown')}`;
  const startYear = reign.starts_year ? `${String(reign.starts_year)} (exact date unknown)` : '';
  const began = knownOr(reign.starts_on, knownOr(startYear, 'unknown'));
  return `${holder} · reign ends ${knownOr(reign.ends_on, 'unknown')}; began ${began}`;
}

function PendingTransfer({
  pending,
  draft,
  disabled,
  onUse,
  onEdit,
}: Readonly<{
  pending: TitleDraft;
  draft: TourDraft;
  disabled: boolean;
  onUse: (draft: TourDraft) => void;
  onEdit: (scope: ScopeKey, reign: ReignDraft) => void;
}>): React.JSX.Element {
  const linkedRole = (scope: ScopeDraft, reign: ReignDraft): ReignLink['role'] | undefined =>
    draft.reign_links.find(
      (link) => scopeKey(link.scope) === scopeKey(scope) && link.key === reign.key,
    )?.role;
  return (
    <>
      <Alert severity="info">
        {draft.reign_mode === 'unfinished'
          ? 'This transfer will be saved with the tour as unfinished history—not a finalized exact-date timeline.'
          : 'This transfer corrects the saved reigns below.'}{' '}
        Review and save below; no link checkboxes are needed.
      </Alert>
      {pending.scopes.flatMap((scope) =>
        scope.reigns
          .filter((reign) => linkedRole(scope, reign))
          .map((reign) => (
            <Stack
              key={`${scopeKey(scope)}:${reign.key}`}
              direction="row"
              gap={1}
              flexWrap="wrap"
              alignItems="center"
            >
              <Typography>
                {transferLine(scope, reign, linkedRole(scope, reign) === 'ending')}
              </Typography>
              <Button disabled={disabled} onClick={() => onEdit(scope, reign)}>
                Edit known dates
              </Button>
            </Stack>
          )),
      )}
      <Button
        disabled={disabled}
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
  );
}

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
}: Readonly<Props>): React.JSX.Element {
  const [regionId, setRegionId] = useState<number | null>(
    () => draft.reigns?.scopes.find((scope) => scope.kind === 'champion')?.region_id ?? null,
  );
  const preparing = useMutation({
    mutationFn: () => proposeTourTitleChange(draft, regionId),
    onSuccess: onUse,
    onSettled: () => onBusy(false),
  });
  const tour = draft.record.tour;
  const pending = draft.reign_links.length > 0 && draft.reigns;
  const busy = disabled || preparing.isPending;
  const prepareLabel = pending
    ? 'Rebuild title transfer from final date'
    : 'Prepare title transfer (keep unknown dates)';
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
        {preparing.isPending ? 'Preparing title change…' : prepareLabel}
      </Button>
      {preparing.error && (
        <Alert severity="error">{titleError(preparing.error)}. Your proposal was retained.</Alert>
      )}
      {pending && (
        <PendingTransfer
          pending={pending}
          draft={draft}
          disabled={busy}
          onUse={onUse}
          onEdit={onEdit}
        />
      )}
    </Stack>
  );
}
