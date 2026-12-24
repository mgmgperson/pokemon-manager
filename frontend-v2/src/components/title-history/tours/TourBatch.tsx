import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import BatchGroup from './BatchGroup';
import { draftedGroup, needsLook, toEntry, type BatchRow, type Preview, type RowGroup } from './batchRows';
import { applyBatch, fetchYearsDraft, proposeBatch, type BatchEntry, type TourBatchResult } from './tourBatchData';
import { fetchTourContext } from './tourData';

/** The most years drafted at once; generating them takes a few minutes. */
const MAX_YEARS = 10;
const SECONDS_PER_TOUR = 0.3;
const EVERYTHING = 'all';
const GRAND = 'grand';

const minutes = (tours: number): string => {
  const total = Math.ceil((tours * SECONDS_PER_TOUR) / 60);
  return total === 1 ? 'about a minute' : `about ${String(total)} minutes`;
};

function regionChoice(value: string): number | null | undefined {
  if (value === EVERYTHING) return undefined;
  return value === GRAND ? null : Number(value);
}

interface Trial extends Preview {
  /** The tours tried, to notice later edits. */
  entries: string;
}

interface Region {
  id: number;
  name: string;
}

const regionLabel = (regions: readonly Region[], id: number | null): string =>
  id === null ? 'Grand' : (regions.find((entry) => entry.id === id)?.name ?? `Region ${String(id)}`);

interface DraftChoice {
  from: string;
  to: string;
  region: string;
  recentWinners: boolean;
}
const FIRST_DRAFT: DraftChoice = { from: '2022', to: '2030', region: EVERYTHING, recentWinners: false };

interface ControlsProps {
  choice: DraftChoice;
  regions: readonly Region[];
  edited: boolean;
  disabled: boolean;
  drafting: boolean;
  onChange: (choice: DraftChoice) => void;
  onDraft: () => void;
}

function DraftControls({ choice, regions, edited, disabled, drafting, onChange, onDraft }: Readonly<ControlsProps>) {
  const years = Number(choice.to) - Number(choice.from) + 1;
  const valid = Number.isInteger(years) && years >= 1 && years <= MAX_YEARS;
  return (
    <>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <TextField
          label="From"
          type="number"
          size="small"
          value={choice.from}
          disabled={disabled}
          onChange={(event) => onChange({ ...choice, from: event.target.value })}
          sx={{ width: 100 }}
        />
        <TextField
          label="To"
          type="number"
          size="small"
          value={choice.to}
          disabled={disabled}
          onChange={(event) => onChange({ ...choice, to: event.target.value })}
          sx={{ width: 100 }}
        />
        <TextField
          select
          label="Region"
          size="small"
          value={choice.region}
          disabled={disabled}
          onChange={(event) => onChange({ ...choice, region: event.target.value })}
          sx={{ minWidth: 180 }}
        >
          <MenuItem value={EVERYTHING}>All regions</MenuItem>
          <MenuItem value={GRAND}>Grand Champion</MenuItem>
          {regions.map((entry) => (
            <MenuItem key={entry.id} value={String(entry.id)}>
              {entry.name}
            </MenuItem>
          ))}
        </TextField>
        <Button variant="outlined" disabled={disabled || !valid} onClick={onDraft}>
          {edited ? 'Draft again (drops your changes)' : 'Draft tours'}
        </Button>
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={choice.recentWinners}
              disabled={disabled}
              onChange={(event) => onChange({ ...choice, recentWinners: event.target.checked })}
            />
          }
          label="Include recent conference winners"
        />
        {drafting && <CircularProgress size={20} aria-label="Drafting" />}
      </Stack>
      {!valid && <Alert severity="info">Choose up to {String(MAX_YEARS)} years, first to last.</Alert>}
    </>
  );
}

function SavedMessage({ result }: Readonly<{ result: TourBatchResult }>) {
  return (
    <Alert severity={result.failed.length ? 'warning' : 'success'}>
      Saved {String(result.saved)} tours.{result.backup && ` Today's backup: ${result.backup}`}
      {result.failed.map((entry) => ` · Stopped: ${entry.reason}. Draft the years again for the rest.`)}
    </Alert>
  );
}

interface SaveBarProps {
  tours: number;
  /** Every ticked tour has a holder and a challenger. */
  complete: boolean;
  /** The trial of exactly these tours, if there was one. */
  trial: Trial | null;
  working: boolean;
  onTry: () => void;
  onSave: () => void;
}

function trialStatus({ tours, complete, trial, working }: Readonly<SaveBarProps>): string {
  if (working) return `This takes ${minutes(tours)}. Keep this page open.`;
  if (!complete) return 'Some ticked tours still need a holder or challenger.';
  if (!trial) return `Try the draft on a copy of the save first (${minutes(tours)}). Nothing is saved.`;
  if (trial.failed.length) return `Tours to fix, marked above: ${String(trial.failed.length)}.`;
  return 'All tours work. The first save of the day also makes a backup.';
}

function SaveBar(props: Readonly<SaveBarProps>) {
  const { tours, complete, trial, working, onTry, onSave } = props;
  return (
    <Stack
      direction="row"
      gap={1}
      alignItems="center"
      sx={{ position: 'sticky', bottom: 0, py: 1, bgcolor: 'background.default', zIndex: 1 }}
    >
      <Button variant="outlined" disabled={!complete || working} onClick={onTry}>
        Try it on a copy
      </Button>
      <Button variant="contained" disabled={!trial || trial.failed.length > 0 || working} onClick={onSave}>
        Save {String(tours)} tours
      </Button>
      {working && <CircularProgress size={24} aria-label="Working" />}
      <Typography variant="body2" color="text.secondary">
        {trialStatus(props)}
      </Typography>
    </Stack>
  );
}

/** Drafts the title tours of a run of years, for the author to look through, try out and save. */
export default function TourBatch(): React.JSX.Element {
  const [choice, setChoice] = useState<DraftChoice>(FIRST_DRAFT);
  const [groups, setGroups] = useState<RowGroup[] | null>(null);
  const [edited, setEdited] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [trial, setTrial] = useState<Trial | null>(null);
  const client = useQueryClient();
  const context = useQuery({
    queryKey: ['tours', 'context', null],
    queryFn: () => fetchTourContext(null),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const rows = useMemo(() => (groups ?? []).flatMap((group) => group.rows), [groups]);
  const included = useMemo(() => rows.filter((row) => row.include), [rows]);
  const entries = useMemo(() => included.map(toEntry).filter((entry): entry is BatchEntry => entry !== null), [included]);
  const entriesKey = useMemo(() => JSON.stringify(entries), [entries]);
  const complete = entries.length > 0 && entries.length === included.length;
  const current = trial?.entries === entriesKey ? trial : null;

  const drafting = useMutation({
    mutationFn: () => fetchYearsDraft(Number(choice.from), Number(choice.to), regionChoice(choice.region), choice.recentWinners),
    onSuccess: (drafted) => {
      setGroups(drafted.map(draftedGroup));
      setEdited(false);
      setTrial(null);
      saving.reset();
    },
  });
  const trying = useMutation({
    mutationFn: () => proposeBatch(entries),
    onSuccess: (proposal) => setTrial({ ...proposal, entries: entriesKey, indexes: included.map((row) => row.id) }),
  });
  const saving = useMutation({
    mutationFn: () => {
      const digests = new Map(current?.tours.map((tour) => [tour.index, tour.digest]));
      return applyBatch(
        entries,
        entries.map((_, index) => digests.get(index) ?? ''),
      );
    },
    onSuccess: () => {
      setGroups(null);
      setTrial(null);
      void client.invalidateQueries({ queryKey: ['tours'] });
    },
  });
  const busy = drafting.isPending || trying.isPending || saving.isPending;

  function updateRows(id: string, update: (rows: BatchRow[]) => BatchRow[]): void {
    setEdited(true);
    setGroups((all) => all?.map((group) => (group.id === id ? { ...group, rows: update(group.rows) } : group)) ?? null);
  }
  const regions = context.data?.regions ?? [];
  const flagged = rows.filter((row) => needsLook(row, current)).length;
  const shown = (groups ?? []).filter((group) => !onlyFlagged || group.rows.some((row) => needsLook(row, current)));

  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Tour batches
      </Typography>
      <Typography color="text.secondary">
        Drafts every title tour for a run of years: the title changes in the reign history, then the defences
        around them. Open a region to change its tours. Nothing is saved until you save the draft.
      </Typography>
      {context.error && <Alert severity="error">{titleError(context.error)}. Select a save first if needed.</Alert>}
      <DraftControls
        choice={choice}
        regions={regions}
        edited={edited}
        disabled={busy}
        drafting={drafting.isPending}
        onChange={setChoice}
        onDraft={() => drafting.mutate()}
      />
      {drafting.error && <Alert severity="error">{titleError(drafting.error)}</Alert>}
      {saving.data && <SavedMessage result={saving.data} />}
      {groups && (
        <>
          <Stack direction="row" gap={2} alignItems="center" flexWrap="wrap">
            <Typography>
              {String(included.length)} tours · {String(flagged)} to check
            </Typography>
            <FormControlLabel
              control={<Checkbox size="small" checked={onlyFlagged} onChange={(event) => setOnlyFlagged(event.target.checked)} />}
              label="Only show ones to check"
            />
          </Stack>
          {[...new Set(shown.map((group) => group.year))].map((year) => (
            <div key={year}>
              <Typography variant="h6" component="h3">
                {year}
              </Typography>
              {shown
                .filter((group) => group.year === year)
                .map((group) => (
                  <BatchGroup
                    key={group.id}
                    group={group}
                    name={regionLabel(regions, group.regionId)}
                    regions={regions}
                    preview={current}
                    disabled={busy}
                    onRows={(update) => updateRows(group.id, update)}
                  />
                ))}
            </div>
          ))}
          <SaveBar
            tours={entries.length}
            complete={complete}
            trial={current}
            working={trying.isPending || saving.isPending}
            onTry={() => trying.mutate()}
            onSave={() => saving.mutate()}
          />
        </>
      )}
      {trying.error && <Alert severity="error">{titleError(trying.error)}</Alert>}
      {saving.error && <Alert severity="error">{titleError(saving.error)}</Alert>}
    </Stack>
  );
}
