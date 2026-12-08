import { Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import type { TourContext, TourRecord } from './tourData';

type TourStop = TourRecord['stops'][number];

interface Props {
  stop: TourStop;
  venues: TourContext['venues'];
  locked: boolean;
  disabled: boolean;
  onLock: (locked: boolean) => void;
  /** When given, the stop's venue and date can be edited in place. */
  onEdit?: (patch: Partial<TourStop>) => void;
}

function stopLabel(stop: TourStop, editable: boolean): string {
  const label = `Stop ${String(stop.ordinal)}`;
  if (editable) return label;
  const isNew = stop.stadium_id === null ? ' (NEW)' : '';
  return `${label}: ${stop.venue_name} · ${stop.city_name}${isNew}`;
}

/** One route stop: its lock for rerolls, and optionally its venue and date. */
export default function RouteStopRow({
  stop,
  venues,
  locked,
  disabled,
  onLock,
  onEdit,
}: Readonly<Props>): React.JSX.Element {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} gap={1} alignItems={{ md: 'center' }}>
      <FormControlLabel
        label={stopLabel(stop, !!onEdit)}
        control={
          <Checkbox
            disabled={disabled}
            checked={locked}
            slotProps={{
              input: { 'aria-label': `Lock stop ${String(stop.ordinal)}: ${stop.venue_name}` },
            }}
            onChange={(_, checked) => onLock(checked)}
          />
        }
      />
      {onEdit && (
        <>
          <TextField
            select
            label={`Venue stop ${String(stop.ordinal)}`}
            value={stop.stadium_id ?? ''}
            disabled={disabled}
            sx={{ minWidth: 250, flex: 1 }}
            onChange={(event) => {
              const venue = venues.find((entry) => entry.id === Number(event.target.value));
              if (!venue) return;
              onEdit({
                venue_key: undefined,
                stadium_id: venue.id,
                venue_name: venue.name,
                city_name: venue.city_name,
                capacity: venue.capacity,
              });
            }}
          >
            {stop.stadium_id === null && <MenuItem value="">NEW: {stop.venue_name}</MenuItem>}
            {venues.map((venue) => (
              <MenuItem key={venue.id} value={venue.id}>
                {venue.name} · {venue.city_name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            type="date"
            label={`Date stop ${String(stop.ordinal)}`}
            value={stop.scheduled_on ?? ''}
            disabled={disabled}
            slotProps={{ inputLabel: { shrink: true } }}
            onChange={(event) => onEdit({ scheduled_on: event.target.value || null })}
          />
          <Typography variant="body2">
            {stop.city_name} · capacity {stop.capacity?.toLocaleString() ?? 'unknown'}
          </Typography>
        </>
      )}
    </Stack>
  );
}
