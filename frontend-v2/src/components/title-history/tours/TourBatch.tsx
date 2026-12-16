import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Chip,
  CircularProgress,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import BatchAddTour from './BatchAddTour';
import BatchRowsTable from './BatchRowsTable';
import {
  defaultMonth,
  earnedLimit,
  filledRow,
  initialRows,
  newRow,
  sameScope,
  toEntry,
  type BatchRow,
} from './batchRows';
import {
  applyBatch,
  fetchBatchFill,
  fetchBatchOutline,
  proposeBatch,
  type BatchEntry,
  type TourBatchOutline,
  type TourBatchProposal,
  type TourBatchResult,
} from './tourBatchData';
import { fetchTourContext, type TourContext } from './tourData';

const FIRST_BATCH_YEAR = 2031;
/** Value of the region picker for the global Grand Champion title. */
const GRAND = 0;

interface Preview extends TourBatchProposal {
  entries: string;
  indexes: string[];
}

function SeatCounters({ outline, rows }: Readonly<{ outline: TourBatchOutline; rows: BatchRow[] }>) {
  return (
    <Stack direction="row" gap={1} flexWrap="wrap">
      {outline.seats.map((seat) => {
        const saved = outline.saved.filter((tour) => tour.label === seat.label).length;
        const planned = rows.filter((row) => row.include && sameScope(row.scope, seat.scope));
        const earned = planned.filter((row) => row.kind !== 'accepted').length;
        const accepted = planned.length - earned;
        const limit = earnedLimit(seat.scope);
        const extra = accepted ? ` (+${String(accepted)} accepted)` : '';
        return (
          <Chip
            key={seat.label}
            color={saved + earned > limit ? 'warning' : 'default'}
            label={`${seat.label}: ${String(saved)} saved + ${String(earned)} planned / ${String(limit)}${extra}`}
          />
        );
      })}
    </Stack>
  );
}

interface PlannerProps {
  context: TourContext;
  outline: TourBatchOutline;
  /** Region of the batch, or null for the Grand Champion title. */
  regionId: number | null;
  onSaved: (result: TourBatchResult) => void;
}

/** One year of one region's tours: lined up, generated on a copy, then saved together. */
function BatchPlanner({ context, outline, regionId, onSaved }: Readonly<PlannerProps>): React.JSX.Element {
  const { year } = outline;
  const [rows, setRows] = useState(() => initialRows(outline));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [added, setAdded] = useState(0);
  const included = rows.filter((row) => row.include);
  const entries = included.map(toEntry);
  const ready = entries.length > 0 && entries.every((entry) => entry !== null);
  const currentEntries: BatchEntry[] = ready ? entries : [];
  const entriesKey = JSON.stringify(currentEntries);
  const previewCurrent = preview !== null && preview.entries === entriesKey;
  const generating = useMutation({
    mutationFn: () => proposeBatch(year, currentEntries),
    onSuccess: (proposal) =>
      setPreview({ ...proposal, entries: entriesKey, indexes: included.map((row) => row.id) }),
  });
  const saving = useMutation({
    mutationFn: () => {
      if (!preview) throw new Error('Generate the batch first');
      const digests = preview.indexes.map(
        (_, index) => preview.tours.find((tour) => tour.index === index)?.digest ?? '',
      );
      return applyBatch(year, currentEntries, digests);
    },
    onSuccess: onSaved,
  });
  const filling = useMutation({
    mutationFn: () => fetchBatchFill(year, regionId),
    onSuccess: (tours) => {
      const fresh = tours.filter(
        (tour) =>
          !rows.some((row) => sameScope(row.scope, tour.scope) && row.challenger.id === tour.challenger.id),
      );
      setRows((current) => [
        ...current,
        ...fresh.map((tour, index) => filledRow(tour, `filled-${String(added + index)}`)),
      ]);
      setAdded((count) => count + fresh.length);
    },
  });
  const busy = generating.isPending || saving.isPending;
  const canSave = previewCurrent && preview.failed.length === 0 && !busy;
  function change(next: BatchRow): void {
    setRows((current) => current.map((row) => (row.id === next.id ? next : row)));
  }
  return (
    <Stack spacing={2}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <SeatCounters outline={outline} rows={rows} />
        <Button variant="outlined" disabled={busy || filling.isPending} onClick={() => filling.mutate()}>
          Fill the year
        </Button>
        {filling.isPending && <CircularProgress size={20} aria-label="Filling the year" />}
      </Stack>
      {filling.error && <Alert severity="error">{titleError(filling.error)}</Alert>}
      {filling.data?.length === 0 && (
        <Alert severity="info">Every seat already has its earned challenges this year.</Alert>
      )}
      {outline.saved.length > 0 && (
        <Typography variant="body2" color="text.secondary">
          Already saved this year:{' '}
          {outline.saved
            .map((tour) => `${tour.starts_on} ${tour.label} ${tour.holder} vs ${tour.challenger} (${tour.winner})`)
            .join('; ')}
        </Typography>
      )}
      <BatchRowsTable
        year={year}
        rows={rows}
        regions={context.regions}
        preview={previewCurrent ? preview : null}
        disabled={busy}
        onChange={change}
        onRemove={(id) => setRows((current) => current.filter((row) => row.id !== id))}
      />
      <Divider />
      <BatchAddTour
        context={context}
        year={year}
        seats={outline.seats}
        defaultMonth={defaultMonth(year, rows.length)}
        disabled={busy}
        onAdd={({ seat, holder, challenger, accepted, month, suggestions }) => {
          setRows((current) => [
            ...current,
            newRow(seat, holder, challenger, { accepted, month, suggestions, id: `added-${String(added)}` }),
          ]);
          setAdded((count) => count + 1);
        }}
      />
      <Divider />
      <Stack direction="row" gap={1} alignItems="center">
        <Button variant="outlined" disabled={!ready || busy} onClick={() => generating.mutate()}>
          Generate preview
        </Button>
        <Button variant="contained" disabled={!canSave} onClick={() => saving.mutate()}>
          Save {String(included.length)} tours
        </Button>
        {busy && <CircularProgress size={24} aria-label="Working" />}
      </Stack>
      <Typography variant="body2" color="text.secondary">
        The preview runs on a copy of the save. Saving backs up the save first, then saves the
        tours in date order and stops if any differs from the preview.
      </Typography>
      {generating.error && <Alert severity="error">{titleError(generating.error)}</Alert>}
      {saving.error && <Alert severity="error">{titleError(saving.error)}</Alert>}
      {preview && !previewCurrent && (
        <Alert severity="info">The tours changed since the preview; generate it again.</Alert>
      )}
    </Stack>
  );
}

export default function TourBatch(): React.JSX.Element {
  const [year, setYear] = useState(FIRST_BATCH_YEAR);
  const [regionId, setRegionId] = useState<number | null>(null);
  const [result, setResult] = useState<TourBatchResult | null>(null);
  const client = useQueryClient();
  const context = useQuery({
    queryKey: ['tours', 'context', null],
    queryFn: () => fetchTourContext(null),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const scope = regionId === GRAND ? null : regionId;
  const outline = useQuery({
    queryKey: ['tours', 'batch-outline', year, regionId],
    queryFn: () => fetchBatchOutline(year, scope),
    enabled: regionId !== null && Number.isInteger(year),
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Tour batches
      </Typography>
      <Typography color="text.secondary">
        Pick a year and region. Reign changes in the history are filled in as title changes; add
        defences from the suggested challengers. Results, dates and routes are generated.
      </Typography>
      {context.error && <Alert severity="error">{titleError(context.error)}. Select a save first if needed.</Alert>}
      <Stack direction="row" gap={1}>
        <TextField
          label="Year"
          type="number"
          size="small"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          sx={{ width: 120 }}
        />
        <TextField
          select
          label="Region"
          size="small"
          value={regionId ?? ''}
          onChange={(event) => setRegionId(Number(event.target.value))}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value={GRAND}>Grand Champion</MenuItem>
          {context.data?.regions.map((region) => (
            <MenuItem key={region.id} value={region.id}>
              {region.name}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {(outline.isFetching || context.isPending) && <CircularProgress aria-label="Loading batch" />}
      {outline.error && <Alert severity="error">{titleError(outline.error)}</Alert>}
      {result && (
        <Alert severity={result.failed.length ? 'warning' : 'success'} onClose={() => setResult(null)}>
          Saved {String(result.saved)} tours. Backup: {result.backup}
          {result.failed.map((entry) => ` · Stopped at tour ${String(entry.index + 1)}: ${entry.reason}`)}
        </Alert>
      )}
      {context.data && outline.data && !outline.isFetching && (
        <BatchPlanner
          key={`${String(year)}:${String(regionId)}:${String(outline.dataUpdatedAt)}`}
          context={context.data}
          outline={outline.data}
          regionId={scope}
          onSaved={(saved) => {
            setResult(saved);
            void client.invalidateQueries({ queryKey: ['tours'] });
          }}
        />
      )}
    </Stack>
  );
}
