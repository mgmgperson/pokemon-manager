import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Autocomplete,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import {
  generateTourPath,
  type PathProposal,
  type TourContext,
  type TourRecord,
  type VenueProposal,
} from './tourData';
import TourItinerary from './TourItinerary';

interface Props {
  context: TourContext;
  regionId: number;
  stops: TourRecord['stops'];
  newVenues: VenueProposal[];
  disabled: boolean;
  onUse: (proposal: PathProposal) => void;
  onBusy: (busy: boolean) => void;
  onEdited?: () => void;
  onEditStops?: (stops: TourRecord['stops']) => void;
}
interface RoutePreview extends PathProposal {
  source: string;
  seed: string;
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
}: Props): React.JSX.Element {
  const [seed, setSeed] = useState<string>(() => crypto.randomUUID());
  const [lockOverrides, setLockOverrides] = useState<Record<number, boolean>>({});
  const locked = stops
    .filter((stop) => lockOverrides[stop.ordinal] ?? true)
    .map((stop) => stop.ordinal);
  const [candidates, setCandidates] = useState(newVenues);
  const [cityId, setCityId] = useState<number | null>(null);
  const [name, setName] = useState(''),
    [capacity, setCapacity] = useState(45000);
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const source = JSON.stringify([context.snapshot, regionId, stops, newVenues, locked, candidates]);
  const proposal = preview?.source === source ? preview : null;
  const allLocked = stops.length === 15 && locked.length === 15;
  const cities = context.venueCities.filter((city) => city.region_id === regionId);
  const generating = useMutation({
    mutationFn: () =>
      generateTourPath(
        context,
        regionId,
        seed,
        stops,
        [
          ...newVenues,
          ...candidates.filter(
            (candidate) => !newVenues.some((venue) => venue.key === candidate.key),
          ),
        ],
        locked,
      ),
    onSuccess: (value) => {
      setPreview({
        ...value,
        source,
        seed,
        stops: value.stops.map((stop) => {
          const original = stops.find(
            (original) => original.ordinal === stop.ordinal && locked.includes(original.ordinal),
          );
          return original
            ? {
                ...stop,
                venue_name: original.venue_name,
                city_name: original.city_name,
                capacity: original.capacity,
              }
            : stop;
        }),
      });
      setSeed(crypto.randomUUID());
    },
    onSettled: () => onBusy(false),
  });
  const busy = disabled || generating.isPending;
  function changed(): void {
    setPreview(null);
    generating.reset();
    onEdited?.();
  }
  function editStop(index: number, patch: Partial<TourRecord['stops'][number]>): void {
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
        Regional venue path
      </Typography>
      <Typography variant="body2">
        Choose one route for the tour: large stadiums, normally one city per stop, ordered to reduce
        travel. The 15 stops cover the longest possible tour; unused stops are kept as reserves.
        Existing locks and Alola anchors stay fixed.
      </Typography>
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
          New route seed
        </Button>
      </Stack>
      {!!stops.length && (
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button
            disabled={busy}
            onClick={() => {
              setLockOverrides(Object.fromEntries(stops.map((stop) => [stop.ordinal, true])));
              changed();
            }}
          >
            Lock all venue stops
          </Button>
          <Button
            disabled={busy || !locked.length}
            onClick={() => {
              setLockOverrides(Object.fromEntries(stops.map((stop) => [stop.ordinal, false])));
              changed();
            }}
          >
            Unlock all venue stops
          </Button>
        </Stack>
      )}
      {stops.map((stop, index) => (
        <Stack
          key={stop.ordinal}
          direction={{ xs: 'column', md: 'row' }}
          gap={1}
          alignItems={{ md: 'center' }}
        >
          <FormControlLabel
            label={
              onEditStops
                ? `Stop ${stop.ordinal}`
                : `Stop ${stop.ordinal}: ${stop.venue_name} · ${stop.city_name}${stop.stadium_id === null ? ' (NEW)' : ''}`
            }
            control={
              <Checkbox
                disabled={busy}
                checked={locked.includes(stop.ordinal)}
                slotProps={{
                  input: { 'aria-label': `Lock stop ${stop.ordinal}: ${stop.venue_name}` },
                }}
                onChange={(_, checked) => {
                  setLockOverrides((previous) => ({ ...previous, [stop.ordinal]: checked }));
                  changed();
                }}
              />
            }
          />
          {onEditStops && (
            <>
              <TextField
                select
                label={`Venue stop ${stop.ordinal}`}
                value={stop.stadium_id ?? ''}
                disabled={busy}
                sx={{ minWidth: 250, flex: 1 }}
                onChange={(event) => {
                  const venue = context.venues.find(
                    (venue) => venue.id === Number(event.target.value),
                  );
                  if (!venue) return;
                  editStop(index, {
                    venue_key: undefined,
                    stadium_id: venue.id,
                    venue_name: venue.name,
                    city_name: venue.city_name,
                    capacity: venue.capacity,
                  });
                }}
              >
                {stop.stadium_id === null && <MenuItem value="">NEW: {stop.venue_name}</MenuItem>}
                {context.venues
                  .filter((venue) => venue.region_id === regionId)
                  .map((venue) => (
                    <MenuItem key={venue.id} value={venue.id}>
                      {venue.name} · {venue.city_name}
                    </MenuItem>
                  ))}
              </TextField>
              <TextField
                type="date"
                label={`Date stop ${stop.ordinal}`}
                value={stop.scheduled_on ?? ''}
                disabled={busy}
                slotProps={{ inputLabel: { shrink: true } }}
                onChange={(event) => editStop(index, { scheduled_on: event.target.value || null })}
              />
              <Typography variant="body2">
                {stop.city_name} · capacity {stop.capacity?.toLocaleString() ?? 'unknown'}
              </Typography>
            </>
          )}
        </Stack>
      ))}
      {allLocked && (
        <Typography variant="body2" color="text.secondary">
          All venue stops are locked. Unlock some or all to reroll this route; Alola anchors always
          remain reserved. Date edits do not lock venues.
        </Typography>
      )}
      <details>
        <summary>Optional new stadium candidates (explicit creation required)</summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          <Typography variant="body2">
            Only cities with 500,000+ people and no existing stadium qualify. Candidates are not
            created now, and unused ones are not included in the tour. Missing coordinates must be
            fixed in city management.
          </Typography>
          <Autocomplete
            options={cities}
            value={cities.find((city) => city.id === cityId) ?? null}
            disabled={busy}
            getOptionLabel={(city) => `${city.name} · ${city.population.toLocaleString()}`}
            onChange={(_, city) => {
              setCityId(city?.id ?? null);
              setName(city ? `${city.name} Stadium` : '');
              onEdited?.();
            }}
            renderInput={(params) => <TextField {...params} label="Eligible city" />}
          />
          <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
            <TextField
              label="Proposed venue name"
              value={name}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                onEdited?.();
              }}
            />
            <TextField
              label="Capacity (30k–60k)"
              type="number"
              value={capacity}
              disabled={busy}
              onChange={(event) => {
                setCapacity(Number(event.target.value));
                onEdited?.();
              }}
            />
            <Button
              disabled={
                busy ||
                candidates.length >= 30 ||
                cityId === null ||
                !name.trim() ||
                !Number.isInteger(capacity) ||
                capacity < 30000 ||
                capacity > 60000 ||
                candidates.some((candidate) => candidate.city_id === cityId) ||
                newVenues.some((venue) => venue.city_id === cityId)
              }
              onClick={() => {
                if (cityId === null) return;
                setCandidates((previous) => [
                  ...previous,
                  { key: crypto.randomUUID(), city_id: cityId, name: name.trim(), capacity },
                ]);
                changed();
              }}
            >
              Add candidate
            </Button>
          </Stack>
          {candidates
            .filter((candidate) => !newVenues.some((venue) => venue.key === candidate.key))
            .map((candidate) => (
              <Stack key={candidate.key} direction="row" gap={1} alignItems="center">
                <Typography>
                  NEW: {candidate.name} · {candidate.capacity.toLocaleString()} seats
                </Typography>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setCandidates((previous) =>
                      previous.filter((venue) => venue.key !== candidate.key),
                    );
                    changed();
                  }}
                >
                  Remove candidate
                </Button>
              </Stack>
            ))}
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
        {generating.isPending
          ? 'Generating path…'
          : stops.length
            ? 'Reroll venue path'
            : 'Generate venue path'}
      </Button>
      {generating.error && (
        <Alert severity="error">
          {titleError(generating.error)}. Your current itinerary is unchanged.
        </Alert>
      )}
      {proposal ? (
        <Stack spacing={1}>
          <Typography variant="subtitle1">
            Unsaved path · normalized map distance {proposal.distance.toFixed(2)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Preview seed: {proposal.seed}. Reroll again for another proposal, or use this path
            below. Tour results stay unchanged.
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
            disabled={busy}
            onClick={() => {
              if (
                stops.length &&
                !window.confirm(
                  'Replace venue stops with this proposed path? Results, participants, dates and reign edits are preserved.',
                )
              )
                return;
              onUse(proposal);
              setPreview(null);
            }}
          >
            Use proposed path
          </Button>
        </Stack>
      ) : (
        onEditStops && (
          <TourItinerary
            context={context}
            regionId={regionId}
            stops={stops}
            newVenues={newVenues}
          />
        )
      )}
    </Stack>
  );
}
