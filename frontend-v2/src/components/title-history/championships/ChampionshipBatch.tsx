import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Button,
  CircularProgress,
  MenuItem,
  Slider,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import { MONTHS } from '../tours/batchRows';
import { fetchTourContext } from '../tours/tourData';
import ChampionshipBracket from './ChampionshipBracket';
import { draftChampionships, saveChampionships, takenElsewhere, type DraftRequest, type Edition } from './championshipData';

const MAX_YEARS = 50;
const EVERYTHING = 'all';
const SCALE_MARKS = [
  { value: 0, label: 'None' },
  { value: 1, label: 'Usual' },
  { value: 2, label: 'Double' },
  { value: 3, label: 'Triple' },
];

const newSeed = (): string => crypto.randomUUID();
const outsiders = (edition: Edition): number =>
  edition.entrants.filter((entry) => entry.region_id !== edition.region_id).length;

function finalLine(edition: Edition): string {
  const [final] = edition.rounds[edition.rounds.length - 1];
  const loser = final.winner === final.a ? final.b : final.a;
  return `${edition.entrants[final.winner].name} beats ${edition.entrants[loser].name} 6-${String(final.loser_score)}`;
}

interface EditionPanelProps {
  edition: Edition;
  drafted: readonly Edition[];
  disabled: boolean;
  onRedraw: () => void;
  onChange: (edition: Edition) => void;
}

function EditionPanel({ edition, drafted, disabled, onRedraw, onChange }: Readonly<EditionPanelProps>) {
  return (
    <Accordion slotProps={{ transition: { unmountOnExit: true } }}>
      <AccordionSummary aria-label={edition.label}>
        <Stack direction="row" gap={2} flexWrap="wrap">
          <Typography sx={{ minWidth: 130 }}>
            {MONTHS[edition.month - 1]} · {edition.region}
          </Typography>
          <Typography color="text.secondary">{finalLine(edition)}</Typography>
          <Typography color="text.secondary">
            {String(outsiders(edition))} from elsewhere
            {edition.fixed_ids.length > 1 && ' · follows your notes'}
            {edition.saved && ' · already saved'}
          </Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        <Button size="small" disabled={disabled} onClick={onRedraw}>
          Reroll this one
        </Button>
        <ChampionshipBracket
          edition={edition}
          taken={takenElsewhere(edition, drafted)}
          draftedIds={drafted.map((other) => other.event_id)}
          disabled={disabled}
          onChange={onChange}
        />
      </AccordionDetails>
    </Accordion>
  );
}

/** Drafts the round of 32 of past Regional Championships around their saved winners. */
export default function ChampionshipBatch(): React.JSX.Element {
  const [from, setFrom] = useState('1996');
  const [to, setTo] = useState('2000');
  const [region, setRegion] = useState(EVERYTHING);
  const [scale, setScale] = useState(1);
  const [editions, setEditions] = useState<Edition[] | null>(null);
  const [edited, setEdited] = useState(false);
  const client = useQueryClient();
  const context = useQuery({
    queryKey: ['tours', 'context', null],
    queryFn: () => fetchTourContext(null),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const drafting = useMutation({
    mutationFn: (request: DraftRequest) => draftChampionships(request),
    onSuccess: (drafted, request) => {
      if (!request.redraw) {
        setEditions(drafted);
        setEdited(false);
        return;
      }
      drafted.forEach(replaceEdition);
    },
  });
  const saving = useMutation({
    mutationFn: (drafted: readonly Edition[]) => saveChampionships(drafted),
    onSuccess: () => {
      setEditions(null);
      setEdited(false);
      void client.invalidateQueries({ queryKey: ['championships'] });
    },
  });
  const replacing = (editions ?? []).filter((edition) => edition.saved).length;
  const years = Number(to) - Number(from) + 1;
  const valid = Number.isInteger(years) && years >= 1 && years <= MAX_YEARS;
  const busy = drafting.isPending || saving.isPending;

  function replaceEdition(next: Edition): void {
    setEdited(true);
    setEditions((all) => all?.map((edition) => (edition.event_id === next.event_id ? next : edition)) ?? null);
  }
  function redraw(edition: Edition): void {
    const others = (editions ?? [])
      .filter((other) => other.year === edition.year && other.event_id !== edition.event_id)
      .map((other) => ({ event_id: other.event_id, trainer_ids: other.entrants.map((entry) => entry.id) }));
    drafting.mutate({
      from: edition.year,
      to: edition.year,
      outsider_scale: scale,
      seed: newSeed(),
      redraw: { event_id: edition.event_id, others },
    });
  }

  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Championships
      </Typography>
      <Typography color="text.secondary">
        Drafts the round of 32 of past Regional Championships, ending in the winners you already have. Open one to
        see its bracket, and pick a name to put someone else there. Nothing is saved until you save the draft.
      </Typography>
      {context.error && <Alert severity="error">{titleError(context.error)}. Select a save first if needed.</Alert>}
      <Stack direction="row" gap={2} alignItems="center" flexWrap="wrap">
        <TextField label="From" type="number" size="small" value={from} disabled={busy} onChange={(event) => setFrom(event.target.value)} sx={{ width: 100 }} />
        <TextField label="To" type="number" size="small" value={to} disabled={busy} onChange={(event) => setTo(event.target.value)} sx={{ width: 100 }} />
        <TextField select label="Region" size="small" value={region} disabled={busy} onChange={(event) => setRegion(event.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value={EVERYTHING}>All regions</MenuItem>
          {(context.data?.regions ?? []).map((entry) => (
            <MenuItem key={entry.id} value={String(entry.id)}>
              {entry.name}
            </MenuItem>
          ))}
        </TextField>
        <Stack sx={{ width: 260, px: 2 }}>
          <Typography variant="caption" id="outsider-scale">
            Outsiders
          </Typography>
          <Slider
            size="small"
            aria-labelledby="outsider-scale"
            min={0}
            max={3}
            step={0.25}
            marks={SCALE_MARKS}
            value={scale}
            disabled={busy}
            onChange={(_, value) => setScale(value)}
          />
        </Stack>
        <Button
          variant="outlined"
          disabled={busy || !valid}
          onClick={() =>
            drafting.mutate({
              from: Number(from),
              to: Number(to),
              region_id: region === EVERYTHING ? undefined : Number(region),
              outsider_scale: scale,
              seed: newSeed(),
            })
          }
        >
          {edited ? 'Draft again (drops your changes)' : 'Draft championships'}
        </Button>
        {busy && <CircularProgress size={20} aria-label="Working" />}
      </Stack>
      {!valid && <Alert severity="info">Choose up to {String(MAX_YEARS)} years, first to last.</Alert>}
      {drafting.error && <Alert severity="error">{titleError(drafting.error)}</Alert>}
      {saving.error && <Alert severity="error">{titleError(saving.error)}</Alert>}
      {saving.data !== undefined && !editions && <Alert severity="success">Saved {String(saving.data)} championships.</Alert>}
      {editions && (
        <Stack direction="row" gap={2} alignItems="center" flexWrap="wrap">
          <Button variant="contained" disabled={busy} onClick={() => saving.mutate(editions)}>
            Save {editions.length === 1 ? 'this championship' : `all ${String(editions.length)} championships`}
          </Button>
          {replacing > 0 && (
            <Typography color="warning.main">{String(replacing)} already saved; saving replaces them.</Typography>
          )}
        </Stack>
      )}
      {[...new Set((editions ?? []).map((edition) => edition.year))].map((year) => (
        <div key={year}>
          <Typography variant="h6" component="h3">
            {year}
          </Typography>
          {(editions ?? [])
            .filter((edition) => edition.year === year)
            .map((edition) => (
              <EditionPanel
                key={edition.event_id}
                edition={edition}
                drafted={editions ?? []}
                disabled={busy}
                onRedraw={() => redraw(edition)}
                onChange={replaceEdition}
              />
            ))}
        </div>
      ))}
    </Stack>
  );
}
