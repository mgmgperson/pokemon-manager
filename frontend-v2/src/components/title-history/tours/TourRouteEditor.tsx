import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { titleError } from '../titleHistoryData';
import {
  generateTourPath,
  MAX_TOUR_STOPS,
  type CapacityPreference,
  type PathProposal,
  type TourContext,
  type TourRecord,
  type VenueProposal,
} from './tourData';
import RouteStopRow from './RouteStopRow';
import TourItinerary from './TourItinerary';
import VenueCandidates from './VenueCandidates';

type TourStop = TourRecord['stops'][number];

const capacityPreferences: { value: CapacityPreference; label: string }[] = [
  { value: 'variety', label: 'More variety' },
  { value: 'large', label: 'Prefer large (default)' },
  { value: 'strong', label: 'Strongly prefer large' },
];

interface Props {
  context: TourContext;
  regionId: number;
  stops: TourStop[];
  newVenues: VenueProposal[];
  disabled: boolean;
  onUse: (proposal: PathProposal) => void;
  onBusy: (busy: boolean) => void;
  onEdited?: () => void;
  onEditStops?: (stops: TourStop[]) => void;
}
interface RoutePreview extends PathProposal {
  /** The inputs the preview was generated from; a preview is stale once they change. */
  source: string;
  seed: string;
}

/** Locked stops keep the venue details already shown, whatever the generator echoes back. */
function keepLockedDetails(
  generated: readonly TourStop[],
  stops: readonly TourStop[],
  locked: readonly number[],
): TourStop[] {
  return generated.map((stop) => {
    const original = stops.find(
      (entry) => entry.ordinal === stop.ordinal && locked.includes(entry.ordinal),
    );
    if (!original) return stop;
    return {
      ...stop,
      venue_name: original.venue_name,
      city_name: original.city_name,
      capacity: original.capacity,
    };
  });
}

function PathPreview({
  context,
  regionId,
  proposal,
  hasStops,
  disabled,
  onUse,
}: Readonly<{
  context: TourContext;
  regionId: number;
  proposal: RoutePreview;
  hasStops: boolean;
  disabled: boolean;
  onUse: () => void;
}>): React.JSX.Element {
  return (
    <Stack spacing={1}>
      <Typography variant="subtitle1">
        Path preview · map distance {proposal.distance.toFixed(2)}
      </Typography>
      {proposal.warnings.map((warning) => (
        <Alert key={warning} severity="info">
          {warning}
        </Alert>
      ))}
      <TourItinerary
        context={context}
        regionId={regionId}
        stops={proposal.stops}
        newVenues={proposal.new_venues}
        plannedOnly
      />
      <Button
        variant="outlined"
        disabled={disabled}
        onClick={() => {
          if (hasStops && !window.confirm('Replace the current venue path?')) return;
          onUse();
        }}
      >
        Use proposed path
      </Button>
    </Stack>
  );
}

export default function TourRouteEditor({
  context,
  regionId,
  stops,
  newVenues,
  disabled,
  onUse,
  onBusy,
  onEdited,
  onEditStops,
}: Readonly<Props>): React.JSX.Element {
  const [seed, setSeed] = useState<string>(() => crypto.randomUUID());
  const [capacityPreference, setCapacityPreference] = useState<CapacityPreference>('large');
  const [lockOverrides, setLockOverrides] = useState<Record<number, boolean>>({});
  const [candidates, setCandidates] = useState(newVenues);
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const locked = stops
    .filter((stop) => lockOverrides[stop.ordinal] ?? true)
    .map((stop) => stop.ordinal);
  const source = JSON.stringify([
    context.snapshot, regionId, stops, newVenues, locked, candidates, capacityPreference,
  ]);
  const proposal = preview?.source === source ? preview : null;
  const allLocked = stops.length === MAX_TOUR_STOPS && locked.length === MAX_TOUR_STOPS;
  const unusedCandidates = candidates.filter(
    (candidate) => !newVenues.some((venue) => venue.key === candidate.key),
  );
  const generating = useMutation({
    mutationFn: () =>
      generateTourPath(context, {
        regionId,
        seed,
        capacityPreference,
        stops,
        newVenues: [...newVenues, ...unusedCandidates],
        locked,
      }),
    onSuccess: (value) => {
      setPreview({ ...value, source, seed, stops: keepLockedDetails(value.stops, stops, locked) });
      setSeed(crypto.randomUUID());
    },
    onSettled: () => onBusy(false),
  });
  const busy = disabled || generating.isPending;
  let generateLabel = stops.length ? 'Reroll venue path' : 'Generate venue path';
  if (generating.isPending) generateLabel = 'Generating path…';
  function changed(): void {
    setPreview(null);
    generating.reset();
    onEdited?.();
  }
  function setLocks(value: (previous: Record<number, boolean>) => Record<number, boolean>): void {
    setLockOverrides(value);
    changed();
  }
  const lockAll = (value: boolean): void =>
    setLocks(() => Object.fromEntries(stops.map((stop) => [stop.ordinal, value])));
  function editStop(index: number, patch: Partial<TourStop>): void {
    // Choosing a venue by hand pins it; date edits leave the lock alone.
    if ('stadium_id' in patch)
      setLockOverrides((previous) => ({ ...previous, [stops[index].ordinal]: true }));
    changed();
    onEditStops?.(
      stops.map((stop, position) => (position === index ? { ...stop, ...patch } : stop)),
    );
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h6" component="h3">
        Venue path · {stops.length}/{MAX_TOUR_STOPS} stops
      </Typography>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <TextField
          select
          label="Stadium size preference"
          value={capacityPreference}
          disabled={busy}
          sx={{ minWidth: 230 }}
          onChange={(event) => {
            const option = capacityPreferences.find((entry) => entry.value === event.target.value);
            if (!option) return;
            setCapacityPreference(option.value);
            changed();
          }}
        >
          {capacityPreferences.map((option) => (
            <MenuItem key={option.value} value={option.value}>
              {option.label}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {!!stops.length && (
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button disabled={busy} onClick={() => lockAll(true)}>
            Lock all
          </Button>
          <Button disabled={busy || !locked.length} onClick={() => lockAll(false)}>
            Unlock all
          </Button>
        </Stack>
      )}
      {stops.map((stop, index) => (
        <RouteStopRow
          key={stop.ordinal}
          stop={stop}
          venues={context.venues.filter((venue) => venue.region_id === regionId)}
          locked={locked.includes(stop.ordinal)}
          disabled={busy}
          onLock={(checked) => setLocks((previous) => ({ ...previous, [stop.ordinal]: checked }))}
          onEdit={onEditStops && ((patch) => editStop(index, patch))}
        />
      ))}
      {allLocked && (
        <Typography variant="body2" color="text.secondary">
          Unlock stops to reroll the path.
        </Typography>
      )}
      <details>
        <summary>Advanced: route seed and new stadiums{!seed.trim() && ' (seed required)'}</summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          {proposal && <Typography>Preview seed: {proposal.seed}</Typography>}
          <Stack direction="row" gap={1} flexWrap="wrap">
            <TextField
              label="Next route seed"
              value={seed}
              disabled={busy}
              onChange={(event) => {
                setSeed(event.target.value);
                changed();
              }}
            />
            <Button
              disabled={busy}
              onClick={() => {
                setSeed(crypto.randomUUID());
                changed();
              }}
            >
              New seed
            </Button>
          </Stack>
          <VenueCandidates
            cities={context.venueCities.filter((city) => city.region_id === regionId)}
            candidates={candidates}
            newVenues={newVenues}
            disabled={busy}
            onCandidates={(next) => {
              setCandidates(next);
              changed();
            }}
            onEdited={onEdited}
          />
        </Stack>
      </details>
      <Button
        variant="outlined"
        disabled={busy || !seed.trim() || allLocked}
        onClick={() => {
          setPreview(null);
          onBusy(true);
          generating.mutate();
        }}
      >
        {generateLabel}
      </Button>
      {generating.error && (
        <Alert severity="error">
          {titleError(generating.error)}. Your current itinerary is unchanged.
        </Alert>
      )}
      {proposal && (
        <PathPreview
          context={context}
          regionId={regionId}
          proposal={proposal}
          hasStops={!!stops.length}
          disabled={busy}
          onUse={() => {
            onUse(proposal);
            setPreview(null);
          }}
        />
      )}
      {!proposal && onEditStops && (
        <TourItinerary context={context} regionId={regionId} stops={stops} newVenues={newVenues} />
      )}
    </Stack>
  );
}
