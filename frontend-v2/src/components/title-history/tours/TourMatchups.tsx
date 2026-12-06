import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import TrainerPicker from '../TrainerPicker';
import { fetchSavedTitleDraft, titleError, type TrainerChoice } from '../titleHistoryData';
import {
  fetchTourMatchups,
  type MatchupCandidate,
  type ReviewedWinner,
  type TourBrief,
  type TourContext,
} from './tourData';

interface Props {
  context: TourContext;
  brief: TourBrief;
  disabled: boolean;
  onPick: (role: 'a' | 'b', candidate: MatchupCandidate) => void;
  onEdited?: () => void;
}
export default function TourMatchups({
  context,
  brief,
  disabled,
  onPick,
  onEdited,
}: Props): React.JSX.Element {
  const [date, setDate] = useState(
      brief.starts_on ?? `${brief.year}-${String(brief.month).padStart(2, '0')}-01`,
    ),
    [seed, setSeed] = useState('matchups');
  const [trainer, setTrainer] = useState<TrainerChoice | null>(null),
    [wonOn, setWonOn] = useState(''),
    [source, setSource] = useState('');
  const [winners, setWinners] = useState<ReviewedWinner[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [page, setPage] = useState(0);
  const [winPrecision, setWinPrecision] = useState<'month' | 'date'>('month');
  const savedHistory = useQuery({
    queryKey: ['title-history-draft', context.saveKey],
    queryFn: fetchSavedTitleDraft,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [request, setRequest] = useState<Parameters<typeof fetchTourMatchups>[1] | null>(null);
  const lookup = useQuery({
    queryKey: ['tour-matchups', context.saveKey, context.snapshot, request],
    enabled: request !== null,
    queryFn: () => fetchTourMatchups(context, request!),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const current =
    request !== null &&
    request.as_of === date &&
    request.region_id === brief.host_region_id &&
    request.incumbent_id === (brief.trainer_a_id || null) &&
    JSON.stringify(request.scope) ===
      JSON.stringify(brief.purpose === 'title' ? brief.contested_scope : null) &&
    JSON.stringify(request.reviewed_winners) === JSON.stringify(winners) &&
    request.seed === seed &&
    request.confirmWinnerContext === confirmed &&
    request.historyRevision === (savedHistory.data?.revision ?? 0);
  function search(nextPage = 0): void {
    setPage(nextPage);
    setRequest({
      as_of: date,
      region_id: brief.host_region_id,
      scope: brief.purpose === 'title' ? brief.contested_scope : null,
      incumbent_id: brief.trainer_a_id || null,
      seed,
      page: nextPage + 1,
      pageSize: 10,
      reviewed_winners: winners,
      confirmWinnerContext: confirmed,
      historyRevision: savedHistory.data?.revision ?? 0,
    });
  }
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
          disabled={
            busy ||
            savedHistory.isPending ||
            !!savedHistory.error ||
            !date ||
            !seed ||
            (!!winners.length && !confirmed)
          }
          onClick={() => search()}
        >
          Look up candidates
        </Button>
      </Stack>
      <details>
        <summary>Reviewed conference-winner context (not persisted)</summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          <Typography variant="body2">
            Imported conference winners are read automatically. Add only additional authored winners
            you have checked. A month-only win in the lookup month remains ambiguous; no exact day
            is invented.
          </Typography>
          <TrainerPicker
            label="Existing winner identity"
            value={trainer}
            disabled={busy}
            onChange={(value) => {
              setTrainer(value);
              onEdited?.();
            }}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={winPrecision === 'date'}
                disabled={busy}
                onChange={(_, checked) => {
                  setWinPrecision(checked ? 'date' : 'month');
                  setWonOn('');
                }}
              />
            }
            label="Exact win day is known"
          />
          <TextField
            type={winPrecision}
            label="Authored win month / date"
            value={wonOn}
            disabled={busy}
            slotProps={{ inputLabel: { shrink: true } }}
            onChange={(event) => {
              setWonOn(event.target.value);
              onEdited?.();
            }}
          />
          <TextField
            label="Source reference"
            value={source}
            disabled={busy}
            onChange={(event) => {
              setSource(event.target.value);
              onEdited?.();
            }}
          />
          <Button
            disabled={busy || !trainer || !wonOn || !source.trim()}
            onClick={() => {
              if (!trainer) return;
              setWinners((previous) => [
                ...previous,
                {
                  trainer_id: trainer.id,
                  region_id: brief.contested_scope?.region_id ?? brief.host_region_id,
                  won_on: wonOn,
                  source_ref: source.trim(),
                },
              ]);
              setConfirmed(false);
            }}
          >
            Add source winner
          </Button>
          {winners.map((winner, index) => (
            <Stack key={index} direction="row" gap={1}>
              <Typography>
                #{winner.trainer_id} ·{' '}
                {context.regions.find((region) => region.id === winner.region_id)?.name} ·{' '}
                {winner.won_on} · {winner.source_ref}
              </Typography>
              <Button
                disabled={busy}
                onClick={() => {
                  setWinners((previous) => previous.filter((_, position) => position !== index));
                  setConfirmed(false);
                }}
              >
                Remove
              </Button>
            </Stack>
          ))}
          <FormControlLabel
            label="I reviewed these source winners, identities and dates."
            control={
              <Checkbox
                disabled={busy}
                checked={confirmed}
                onChange={(_, value) => setConfirmed(value)}
              />
            }
          />
        </Stack>
      </details>
      {lookup.isFetching && <CircularProgress aria-label="Looking up historical matchup context" />}
      {lookup.error && (
        <Alert severity="error">{titleError(lookup.error)}. Inputs were retained.</Alert>
      )}
      {lookup.data && !current && (
        <Alert severity="warning">
          Lookup inputs changed. Run the lookup again before using suggestions.
        </Alert>
      )}
      {lookup.data && current && (
        <>
          {lookup.data.warnings.map((warning) => (
            <Alert severity="info" key={warning}>
              {warning}
            </Alert>
          ))}
          {lookup.data.incumbents.map((candidate) => (
            <Stack direction="row" gap={1} flexWrap="wrap" key={candidate.id}>
              <Typography>
                {candidate.uncertain ? 'Possible incumbent' : 'Historical incumbent'}:{' '}
                {candidate.name} (#{candidate.id}) · {candidate.reasons.join(' · ')}
              </Typography>
              <Button disabled={busy} onClick={() => pick('a', candidate)}>
                Use as A
              </Button>
            </Stack>
          ))}
          <TableContainer>
            <Table size="small" aria-label="Historical matchup suggestions">
              <TableHead>
                <TableRow>
                  <TableCell>Candidate</TableCell>
                  <TableCell>Age at lookup</TableCell>
                  <TableCell>Evidence</TableCell>
                  <TableCell>Choose</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {lookup.data.candidates.map((candidate) => (
                  <TableRow key={candidate.id}>
                    <TableCell>
                      {candidate.name} (#{candidate.id})
                    </TableCell>
                    <TableCell>{candidate.age ?? 'Unknown'}</TableCell>
                    <TableCell>{candidate.reasons.join(' · ')}</TableCell>
                    <TableCell>
                      <Button disabled={busy} onClick={() => pick('b', candidate)}>
                        {candidate.uncertain ? 'Confirm ordering / use as B' : 'Use as B'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!lookup.data.candidates.length && (
                  <TableRow>
                    <TableCell colSpan={4}>
                      No evidenced candidates at this date. Add reviewed source context or pick
                      identities manually; no missing participants were invented.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={lookup.data.total}
            page={page}
            rowsPerPage={10}
            rowsPerPageOptions={[10]}
            onPageChange={(_, next) => search(next)}
          />
        </>
      )}
    </Stack>
  );
}
