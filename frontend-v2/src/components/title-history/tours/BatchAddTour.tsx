import { useState } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import { MONTHS, tourMonths } from './batchRows';
import type { BatchChoice, BatchPerson, BatchSeat } from './tourBatchData';
import { fetchTourMatchups, type MatchupCandidate, type TourContext } from './tourData';

interface Props {
  context: TourContext;
  year: number;
  seats: BatchSeat[];
  defaultMonth: number;
  disabled: boolean;
  onAdd: (added: AddedTour) => void;
}

export interface AddedTour {
  seat: BatchSeat;
  holder: BatchPerson;
  challenger: BatchChoice;
  suggestions: BatchChoice[];
  accepted: boolean;
  month: number;
}

const PAGE_SIZE = 8;

interface Lookup {
  seatIndex: number;
  holderId: number;
  month: number;
  page: number;
}

/** Picks a seat, its holder and a challenger from the existing matchup suggestions. */
export default function BatchAddTour({
  context,
  year,
  seats,
  defaultMonth,
  disabled,
  onAdd,
}: Readonly<Props>): React.JSX.Element {
  const [seatIndex, setSeatIndex] = useState(0);
  const [holderId, setHolderId] = useState<number | ''>('');
  const [month, setMonth] = useState(defaultMonth);
  const [accepted, setAccepted] = useState(false);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const seatAt = (index: number): BatchSeat | undefined =>
    index < seats.length ? seats[index] : undefined;
  const seat = seatAt(seatIndex);
  const lookupSeat = lookup ? seatAt(lookup.seatIndex) : undefined;
  const suggestions = useQuery({
    queryKey: ['tour-batch-matchups', context.saveKey, context.snapshot, year, lookup],
    queryFn:
      lookup && lookupSeat
        ? () =>
            fetchTourMatchups(context, {
              as_of: `${String(year)}-${String(lookup.month).padStart(2, '0')}-15`,
              region_id: lookupSeat.scope.region_id ?? context.regions[0].id,
              scope: lookupSeat.scope,
              incumbent_id: lookup.holderId,
              seed: `batch-${String(year)}`,
              reviewed_winners: [],
              confirmWinnerContext: false,
              page: lookup.page + 1,
              pageSize: PAGE_SIZE,
            })
        : skipToken,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const holder = seat?.holders.find((entry) => entry.id === holderId);
  const lookupHolder = lookupSeat?.holders.find((entry) => entry.id === lookup?.holderId);
  function add(candidate: MatchupCandidate): void {
    if (!lookup || !lookupSeat || !lookupHolder) return;
    const choices = (suggestions.data?.candidates ?? []).map((entry) => ({
      id: entry.id,
      name: entry.name,
      reason: entry.reasons.slice(0, 2).join(' · '),
    }));
    onAdd({
      seat: lookupSeat,
      holder: lookupHolder,
      challenger: choices.find((entry) => entry.id === candidate.id) ?? { ...candidate, reason: '' },
      suggestions: choices.filter((entry) => entry.id !== candidate.id),
      accepted,
      month: lookup.month,
    });
  }
  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle1">Add a defence</Typography>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
        <TextField
          select
          size="small"
          label="Seat"
          value={seatIndex}
          disabled={disabled}
          onChange={(event) => {
            setSeatIndex(Number(event.target.value));
            setHolderId('');
          }}
          sx={{ minWidth: 180 }}
        >
          {seats.map((entry, index) => (
            <MenuItem key={entry.label} value={index}>
              {entry.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Holder"
          value={holderId}
          disabled={disabled || !seat?.holders.length}
          onChange={(event) => setHolderId(Number(event.target.value))}
          sx={{ minWidth: 180 }}
        >
          {seat?.holders.map((entry) => (
            <MenuItem key={entry.id} value={entry.id}>
              {entry.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Month"
          value={month}
          disabled={disabled}
          onChange={(event) => setMonth(Number(event.target.value))}
        >
          {tourMonths(year).map((entry) => (
            <MenuItem key={entry} value={entry}>
              {MONTHS[entry - 1]}
            </MenuItem>
          ))}
        </TextField>
        <FormControlLabel
          control={
            <Checkbox
              checked={accepted}
              disabled={disabled}
              onChange={(event) => setAccepted(event.target.checked)}
            />
          }
          label="Accepted defence (outside earned slots)"
        />
        <Button
          variant="outlined"
          disabled={disabled || !holder}
          onClick={() => holder && setLookup({ seatIndex, holderId: holder.id, month, page: 0 })}
        >
          Suggest challengers
        </Button>
      </Stack>
      {suggestions.isFetching && <CircularProgress size={24} aria-label="Loading suggestions" />}
      {suggestions.error && <Alert severity="error">{titleError(suggestions.error)}</Alert>}
      {suggestions.data && lookup && (
        <Stack spacing={1}>
          {!suggestions.data.candidates.length && (
            <Typography color="text.secondary">No suggested challengers for this seat and date.</Typography>
          )}
          <List dense disablePadding>
            {suggestions.data.candidates.map((candidate) => (
              <ListItem
                key={candidate.id}
                secondaryAction={
                  <Button size="small" disabled={disabled} onClick={() => add(candidate)}>
                    Add
                  </Button>
                }
              >
                <ListItemText
                  primary={candidate.age === null ? candidate.name : `${candidate.name} (${String(candidate.age)})`}
                  secondary={candidate.reasons.join(' · ')}
                />
              </ListItem>
            ))}
          </List>
          <Stack direction="row" gap={1}>
            <Button
              size="small"
              disabled={lookup.page === 0}
              onClick={() => setLookup({ ...lookup, page: lookup.page - 1 })}
            >
              Previous
            </Button>
            <Button
              size="small"
              disabled={(lookup.page + 1) * PAGE_SIZE >= suggestions.data.total}
              onClick={() => setLookup({ ...lookup, page: lookup.page + 1 })}
            >
              Next
            </Button>
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}
