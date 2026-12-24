import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import type { TourBattle, TourSeries, TourStop, TourView } from './tourViewData';

const STOP_COLUMNS = 3;

interface Props {
  tour: TourView;
  selected: number | null;
  onSelect: (ordinal: number) => void;
}

/** "Series 1 · Hilda Touka won 5–3", or level while unfinished. */
function seriesHeading({ ordinal, wins_a, wins_b }: TourSeries, [a, b]: TourView['trainers']): string {
  if (wins_a === wins_b) return `Series ${String(ordinal)} · ${String(wins_a)}–${String(wins_b)}`;
  const winner = wins_a > wins_b ? a : b;
  return `Series ${String(ordinal)} · ${winner.name} won ${String(Math.max(wins_a, wins_b))}–${String(Math.min(wins_a, wins_b))}`;
}

/** The battle's winner, with their score first. */
function battleResult(battle: TourBattle, [a, b]: TourView['trainers']): string {
  const winner = battle.winner_id === a.id ? a : b;
  if (battle.score_a === null || battle.score_b === null) return winner.name;
  const [own, other] = winner === a ? [battle.score_a, battle.score_b] : [battle.score_b, battle.score_a];
  return `${winner.name} ${String(own)}–${String(other)}`;
}

function StopRow({ tour, stop, selected, onSelect }: Readonly<Props & { stop: TourStop }>): React.JSX.Element {
  return (
    <TableRow
      hover
      selected={selected === stop.ordinal}
      onClick={() => onSelect(stop.ordinal)}
      sx={{ cursor: 'pointer' }}
    >
      <TableCell>
        {stop.ordinal}
        <Typography variant="caption" className="!block text-gray-400 whitespace-nowrap">
          {formatHistoryDate(stop.scheduled_on)}
        </Typography>
      </TableCell>
      <TableCell>
        {stop.venue_name}
        <Typography variant="caption" className="!block text-gray-400">
          <Link to={`/cities/${String(stop.city_id)}`} className="no-underline text-blue-400 hover:text-blue-300">
            {stop.city_name}
          </Link>
          {stop.capacity !== null && ` · ${stop.capacity.toLocaleString()} seats`}
        </Typography>
      </TableCell>
      <TableCell>
        {stop.battles.map((battle) => (
          <div key={battle.ordinal}>{battleResult(battle, tour.trainers)}</div>
        ))}
      </TableCell>
    </TableRow>
  );
}

/** Each day of a tour, grouped by series. */
export default function TourStopTable({ tour, selected, onSelect }: Readonly<Props>): React.JSX.Element {
  return (
    <TableContainer>
      <Table size="small" aria-label="Tour stops and results">
        <TableHead>
          <TableRow>
            <TableCell>Stop</TableCell>
            <TableCell>Stadium</TableCell>
            <TableCell>Battles</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {tour.series.map((series) => (
            <Fragment key={series.ordinal}>
              <TableRow>
                <TableCell colSpan={STOP_COLUMNS} className="!pt-4 !font-bold">
                  {seriesHeading(series, tour.trainers)}
                </TableCell>
              </TableRow>
              {tour.stops
                .filter((stop) => stop.series_ordinal === series.ordinal)
                .map((stop) => (
                  <StopRow key={stop.ordinal} tour={tour} stop={stop} selected={selected} onSelect={onSelect} />
                ))}
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
