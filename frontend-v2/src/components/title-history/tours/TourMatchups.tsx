import { useState } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { Alert, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import { fetchSavedTitleDraft, titleError } from '../titleHistoryData';
import {
  fetchTourMatchups,
  type MatchupCandidate,
  type MatchupQuery,
  type ReviewedWinner,
  type TourBrief,
  type TourContext,
} from './tourData';
import MatchupResults from './MatchupResults';
import MatchupWinnerContext from './MatchupWinnerContext';

interface Props {
  context: TourContext;
  brief: TourBrief;
  disabled: boolean;
  onPick: (role: 'a' | 'b', candidate: MatchupCandidate) => void;
  onEdited?: () => void;
}

const PAGE_SIZE = 10;

/** A lookup needs a date and seed, and any added winners must be confirmed first. */
const lookupReady = (query: MatchupQuery): boolean =>
  !!query.as_of && !!query.seed && (!query.reviewed_winners.length || query.confirmWinnerContext);

export default function TourMatchups({
  context,
  brief,
  disabled,
  onPick,
  onEdited,
}: Readonly<Props>): React.JSX.Element {
  const [date, setDate] = useState(
    brief.starts_on ?? `${String(brief.year)}-${String(brief.month).padStart(2, '0')}-01`,
  );
  const [seed, setSeed] = useState('matchups');
  const [winners, setWinners] = useState<ReviewedWinner[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [requested, setRequested] = useState<{ query: MatchupQuery; page: number } | null>(null);
  const savedHistory = useQuery({
    queryKey: ['title-history-draft', context.saveKey],
    queryFn: fetchSavedTitleDraft,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const lookup = useQuery({
    queryKey: ['tour-matchups', context.saveKey, context.snapshot, requested],
    queryFn: requested
      ? () =>
          fetchTourMatchups(context, {
            ...requested.query,
            page: requested.page + 1,
            pageSize: PAGE_SIZE,
          })
      : skipToken,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const query: MatchupQuery = {
    as_of: date,
    region_id: brief.host_region_id,
    scope: brief.purpose === 'title' ? brief.contested_scope : null,
    incumbent_id: brief.trainer_a_id || null,
    seed,
    reviewed_winners: winners,
    confirmWinnerContext: confirmed,
    historyRevision: savedHistory.data?.revision ?? 0,
  };
  // Suggestions are only usable while they answer the inputs currently on screen.
  const current = requested !== null && JSON.stringify(requested.query) === JSON.stringify(query);
  const search = (page = 0): void => setRequested({ query, page });
  const busy = disabled || lookup.isFetching;
  function pick(role: 'a' | 'b', candidate: MatchupCandidate): void {
    if (
      candidate.uncertain &&
      !window.confirm(
        `${candidate.name}: historical timing/membership is ambiguous. Confirm you checked the source ordering before choosing this participant.`,
      )
    )
      return;
    onPick(role, candidate);
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h6" component="h3">
        Matchup suggestions — author selection only
      </Typography>
      <Typography variant="body2">
        Uses imported conference winner awards and saved unfinished reign history
        {savedHistory.data ? ` (version ${savedHistory.data.revision})` : ''}. E4 challengers need a
        recorded win; Champion challengers need historical E4 membership. Unsaved Reigns edits are
        not used.
      </Typography>
      <Button disabled={busy} onClick={() => void savedHistory.refetch()}>
        Refresh saved history
      </Button>
      {savedHistory.error && (
        <Alert severity="error">
          {titleError(savedHistory.error)}. Refresh saved history before lookup.
        </Alert>
      )}
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField
          type="date"
          label="Historical lookup date"
          value={date}
          disabled={busy}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => {
            setDate(event.target.value);
            onEdited?.();
          }}
          helperText="Independent lookup date; does not change the tour schedule."
        />
        <TextField
          label="Suggestion seed"
          value={seed}
          disabled={busy}
          onChange={(event) => {
            setSeed(event.target.value);
            onEdited?.();
          }}
        />
        <Button
          disabled={busy || !savedHistory.isSuccess || !lookupReady(query)}
          onClick={() => search()}
        >
          Look up candidates
        </Button>
      </Stack>
      <MatchupWinnerContext
        regions={context.regions}
        regionId={brief.contested_scope?.region_id ?? brief.host_region_id}
        winners={winners}
        confirmed={confirmed}
        disabled={busy}
        onWinners={setWinners}
        onConfirmed={setConfirmed}
        onEdited={onEdited}
      />
      {lookup.isFetching && <CircularProgress aria-label="Looking up historical matchup context" />}
      {lookup.error && (
        <Alert severity="error">{titleError(lookup.error)}. Inputs were retained.</Alert>
      )}
      {lookup.data &&
        (current ? (
          <MatchupResults
            matchups={lookup.data}
            page={requested.page}
            disabled={busy}
            onPick={pick}
            onPage={search}
          />
        ) : (
          <Alert severity="warning">
            Lookup inputs changed. Run the lookup again before using suggestions.
          </Alert>
        ))}
    </Stack>
  );
}
