import { useState, type Dispatch, type SetStateAction } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import BatchRowsTable from './BatchRowsTable';
import {
  defaultMonth,
  earnedLimit,
  initialRows,
  newRow,
  refill,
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
  type BatchSeat,
  type TourBatchOutline,
  type TourBatchProposal,
  type TourBatchResult,
} from './tourBatchData';
import { fetchTourContext, type TourContext } from './tourData';

const FIRST_BATCH_YEAR = 2031;
const isBatchYear = (year: number): boolean => Number.isInteger(year) && year >= 1900 && year <= 2200;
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

function SavedThisYear({ outline }: Readonly<{ outline: TourBatchOutline }>) {
  if (!outline.saved.length) return null;
  return (
    <Typography variant="body2" color="text.secondary">
      Already saved this year:{' '}
      {outline.saved
        .map((tour) => `${tour.starts_on} ${tour.label} ${tour.holder} vs ${tour.challenger} (${tour.winner})`)
        .join('; ')}
    </Typography>
  );
}

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function RecentWinnersToggle({ checked, onChange }: Readonly<ToggleProps>) {
  return (
    <FormControlLabel
      control={<Checkbox size="small" checked={checked} onChange={(event) => onChange(event.target.checked)} />}
      label="Include recent conference winners"
    />
  );
}

interface AddDefenceProps {
  outline: TourBatchOutline;
  disabled: boolean;
  onAdd: (seat: BatchSeat) => void;
}

function AddDefenceButtons({ outline, disabled, onAdd }: Readonly<AddDefenceProps>) {
  return (
    <Stack direction="row" gap={1} flexWrap="wrap">
      {outline.seats.map((seat) => (
        <Button
          key={seat.label}
          size="small"
          disabled={disabled || !seat.holders.length}
          onClick={() => onAdd(seat)}
        >
          + {seat.label} defence
        </Button>
      ))}
    </Stack>
  );
}

interface PlannerProps {
  context: TourContext;
  outline: TourBatchOutline;
  /** Region of the batch, or null for the Grand Champion title. */
  regionId: number | null;
  rows: BatchRow[];
  setRows: Dispatch<SetStateAction<BatchRow[]>>;
  recentWinners: boolean;
  onRecentWinners: (include: boolean) => void;
  onSaved: (result: TourBatchResult) => void;
}

/** One year of one region's tours: lined up, generated on a copy, then saved together. */
function BatchPlanner({
  context,
  outline,
  regionId,
  rows,
  setRows,
  recentWinners,
  onRecentWinners,
  onSaved,
}: Readonly<PlannerProps>): React.JSX.Element {
  const { year } = outline;
  const [preview, setPreview] = useState<Preview | null>(null);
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
    mutationFn: () => fetchBatchFill(year, regionId, recentWinners),
    onSuccess: (tours) => setRows((current) => refill(current, tours)),
  });
  const busy = generating.isPending || saving.isPending;
  const canSave = previewCurrent && preview.failed.length === 0 && !busy;
  function change(next: BatchRow): void {
    setRows((current) => current.map((row) => (row.id === next.id ? { ...next, filled: false } : row)));
  }
  return (
    <Stack spacing={2}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <SeatCounters outline={outline} rows={rows} />
        <Button variant="outlined" disabled={busy || filling.isPending} onClick={() => filling.mutate()}>
          Fill the year
        </Button>
        {regionId !== null && <RecentWinnersToggle checked={recentWinners} onChange={onRecentWinners} />}
        {filling.isPending && <CircularProgress size={20} aria-label="Filling the year" />}
      </Stack>
      {filling.error && <Alert severity="error">{titleError(filling.error)}</Alert>}
      {filling.data?.length === 0 && (
        <Alert severity="info">Nothing to fill: the seats have their earned challenges, or no challengers are left to suggest.</Alert>
      )}
      <SavedThisYear outline={outline} />
      <BatchRowsTable
        year={year}
        rows={rows}
        regions={context.regions}
        valid={outline.valid}
        preview={previewCurrent ? preview : null}
        disabled={busy}
        onChange={change}
        onRemove={(id) => setRows((current) => current.filter((row) => row.id !== id))}
      />
      <AddDefenceButtons
        outline={outline}
        disabled={busy}
        onAdd={(seat) => setRows((current) => [...current, newRow(seat, defaultMonth(year, current.length))])}
      />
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
        The preview runs on a copy of the save. The day&apos;s first batch backs up the save. Tours
        save in date order, stopping if any differs from the preview.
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
  const [yearText, setYearText] = useState(String(FIRST_BATCH_YEAR));
  const year = Number(yearText);
  const [regionId, setRegionId] = useState<number | null>(null);
  /** Lined-up rows by year and region, kept while the author looks at another batch. */
  const [drafts, setDrafts] = useState<Partial<Record<string, BatchRow[]>>>({});
  const [recentWinners, setRecentWinners] = useState(true);
  const batchKey = `${yearText}:${String(regionId)}`;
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
    enabled: regionId !== null && isBatchYear(year),
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Tour batches
      </Typography>
      <Typography color="text.secondary">
        Pick a year and region. Title changes come from the reign history; fill the year or add defences
        yourself. Results, dates and routes are generated.
      </Typography>
      {context.error && <Alert severity="error">{titleError(context.error)}. Select a save first if needed.</Alert>}
      <Stack direction="row" gap={1}>
        <TextField
          label="Year"
          type="number"
          size="small"
          value={yearText}
          onChange={(event) => setYearText(event.target.value)}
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
          Saved {String(result.saved)} tours.{result.backup && ` Today's backup: ${result.backup}`}
          {result.failed.map((entry) => ` · Stopped at tour ${String(entry.index + 1)}: ${entry.reason}`)}
        </Alert>
      )}
      {context.data && outline.data && !outline.isFetching && (
        <BatchPlanner
          key={batchKey}
          context={context.data}
          outline={outline.data}
          regionId={scope}
          rows={drafts[batchKey] ?? initialRows(outline.data)}
          setRows={(update) =>
            setDrafts((current) => {
              const rows = current[batchKey] ?? initialRows(outline.data);
              return { ...current, [batchKey]: typeof update === 'function' ? update(rows) : update };
            })
          }
          recentWinners={recentWinners}
          onRecentWinners={setRecentWinners}
          onSaved={(saved) => {
            setResult(saved);
            setDrafts((current) => ({ ...current, [batchKey]: undefined }));
            void client.invalidateQueries({ queryKey: ['tours'] });
          }}
        />
      )}
    </Stack>
  );
}
