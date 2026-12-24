import { useState } from 'react';
import {
  Alert,
  Button,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import RouteMap from './RouteMap';
import { mapPoint, type RoutePoint } from './routePoints';
import type { TourContext, TourRecord, VenueProposal } from './tourData';

interface Props {
  context: TourContext;
  regionId: number;
  stops: TourRecord['stops'];
  newVenues?: VenueProposal[];
  plannedOnly?: boolean;
}

type TourStop = TourRecord['stops'][number];
type StopPoint = RoutePoint<TourStop>;

function stopPoints(
  context: TourContext,
  stops: readonly TourStop[],
  newVenues: readonly VenueProposal[],
): StopPoint[] {
  return stops.map((stop) => {
    const proposal = newVenues.find((venue) => venue.key === stop.venue_key);
    const place =
      stop.stadium_id === null
        ? context.venueCities.find((city) => city.id === proposal?.city_id)
        : context.venues.find((venue) => venue.id === stop.stadium_id);
    return { stop, point: mapPoint(place?.x_coordinate, place?.y_coordinate) };
  });
}

interface SelectionProps {
  points: readonly StopPoint[];
  plannedOnly: boolean;
  selected: number | null;
  onSelect: (ordinal: number) => void;
}

function ItineraryTable({
  points,
  plannedOnly,
  selected,
  onSelect,
}: Readonly<SelectionProps>): React.JSX.Element {
  return (
    <TableContainer>
      <Table size="small" aria-label="Tour itinerary text alternative">
        <TableHead>
          <TableRow>
            <TableCell>Stop</TableCell>
            <TableCell>Venue / city</TableCell>
            <TableCell>Date / status</TableCell>
            <TableCell>Capacity</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {points.map(({ stop, point }) => (
            <TableRow key={stop.ordinal} selected={stop.ordinal === selected}>
              <TableCell>
                <Button
                  aria-pressed={selected === stop.ordinal}
                  onClick={() => onSelect(stop.ordinal)}
                >
                  Stop {stop.ordinal}
                </Button>
              </TableCell>
              <TableCell>
                {stop.venue_name}
                {stop.stadium_id === null ? ' (NEW)' : ''} · {stop.city_name}
                {!point ? ' · coordinates unavailable' : ''}
              </TableCell>
              <TableCell>
                {stop.scheduled_on ?? (plannedOnly ? 'Potential; undated' : 'Unused/undated')}
              </TableCell>
              <TableCell>{stop.capacity?.toLocaleString() ?? 'Unknown'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export default function TourItinerary({
  context,
  regionId,
  stops,
  newVenues = [],
  plannedOnly = false,
}: Readonly<Props>): React.JSX.Element {
  const [selected, setSelected] = useState<number | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const region = context.regions.find((entry) => entry.id === regionId);
  const points = stopPoints(context, stops, newVenues);
  const chosen = stops.find((stop) => stop.ordinal === selected);
  if (!stops.length)
    return (
      <Alert severity="info">
        No venue itinerary yet. Propose a route or supply explicit venue stops.
      </Alert>
    );
  return (
    <Stack spacing={2}>
      <Typography variant="h6" component="h3">
        {region?.name ?? 'Region'} itinerary
      </Typography>
      <Typography variant="body2">
        Numbered playing stops—not calendar days. Solid legs are dated; dashed legs are
        potential/unused. Break days remain in the calendar, not the route. Select a marker or table
        entry for details.
      </Typography>
      {!region || imageFailed ? (
        <Alert severity="warning">Map image unavailable; the itinerary table remains usable.</Alert>
      ) : (
        <RouteMap
          regionName={region.name}
          points={points}
          plannedOnly={plannedOnly}
          selected={selected}
          onSelect={setSelected}
          onImageError={() => setImageFailed(true)}
        />
      )}
      {points.some((value) => value.point === null) && (
        <Alert severity="warning">
          Some stops have no valid coordinates; they remain in the table. Route lines do not bridge
          missing points.
        </Alert>
      )}
      {chosen && (
        <Alert severity="info">
          Stop {chosen.ordinal}: {chosen.venue_name} · {chosen.city_name} ·{' '}
          {chosen.scheduled_on ?? (plannedOnly ? 'Potential stop; no date yet' : 'Unused/undated')}{' '}
          ·{' '}
          {chosen.capacity === null
            ? 'capacity unknown'
            : `${chosen.capacity.toLocaleString()} seats`}
        </Alert>
      )}
      <ItineraryTable
        points={points}
        plannedOnly={plannedOnly}
        selected={selected}
        onSelect={setSelected}
      />
    </Stack>
  );
}
