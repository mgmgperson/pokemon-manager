import { useState } from 'react';
import { Autocomplete, Button, Stack, TextField, Typography } from '@mui/material';
import type { TourContext, VenueProposal } from './tourData';

/** Limits on proposed new stadiums; the server validates the same ones. */
const MAX_CANDIDATES = 30;
const MIN_CAPACITY = 30_000;
const MAX_CAPACITY = 60_000;

interface Props {
  cities: TourContext['venueCities'];
  candidates: VenueProposal[];
  /** New stadiums already in the route; they are listed elsewhere and cannot be removed here. */
  newVenues: VenueProposal[];
  disabled: boolean;
  onCandidates: (candidates: VenueProposal[]) => void;
  onEdited?: () => void;
}

/** Optional new stadiums the path generator may use; nothing is created until a reviewed save. */
export default function VenueCandidates({
  cities,
  candidates,
  newVenues,
  disabled,
  onCandidates,
  onEdited,
}: Readonly<Props>): React.JSX.Element {
  const [cityId, setCityId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState(45000);
  const cityTaken = [...candidates, ...newVenues].some((venue) => venue.city_id === cityId);
  const validCapacity =
    Number.isInteger(capacity) && capacity >= MIN_CAPACITY && capacity <= MAX_CAPACITY;
  const canAdd =
    candidates.length < MAX_CANDIDATES &&
    cityId !== null &&
    !!name.trim() &&
    validCapacity &&
    !cityTaken;
  return (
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
          disabled={disabled}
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
            disabled={disabled}
            onChange={(event) => {
              setName(event.target.value);
              onEdited?.();
            }}
          />
          <TextField
            label="Capacity (30k–60k)"
            type="number"
            value={capacity}
            disabled={disabled}
            onChange={(event) => {
              setCapacity(Number(event.target.value));
              onEdited?.();
            }}
          />
          <Button
            disabled={disabled || !canAdd}
            onClick={() => {
              if (cityId === null) return;
              onCandidates([
                ...candidates,
                { key: crypto.randomUUID(), city_id: cityId, name: name.trim(), capacity },
              ]);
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
                disabled={disabled}
                onClick={() =>
                  onCandidates(candidates.filter((venue) => venue.key !== candidate.key))
                }
              >
                Remove candidate
              </Button>
            </Stack>
          ))}
      </Stack>
    </details>
  );
}
