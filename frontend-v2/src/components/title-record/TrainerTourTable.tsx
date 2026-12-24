import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Typography,
} from '@mui/material';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import { titleName, type TrainerTour } from './titleRecordData';

const PAGE_SIZE = 10;

function purpose({ title, defending, host_region_name }: TrainerTour): string {
  if (!title) return `Friendly in ${host_region_name}`;
  return `${titleName(title)} · ${defending ? 'defence' : 'challenge'}`;
}

function TourRow({ tour }: Readonly<{ tour: TrainerTour }>): React.JSX.Element {
  const seriesWon = tour.series.filter(([own, other]) => own > other).length;
  const seriesLost = tour.series.filter(([own, other]) => own < other).length;
  return (
    <TableRow hover>
      <TableCell>
        <Link to={`/tours/${String(tour.id)}`} className="no-underline text-blue-400 hover:text-blue-300">
          {formatHistoryDate(tour.ends_on)}
        </Link>
      </TableCell>
      <TableCell>
        <Link
          to={`/trainers/${String(tour.opponent_id)}`}
          className="no-underline text-blue-400 hover:text-blue-300"
        >
          {tour.opponent_name}
        </Link>
        {tour.nickname && (
          <Link to={`/tours/${String(tour.id)}`} className="no-underline">
            <Typography variant="caption" className="!block !text-yellow-400 hover:!text-yellow-300">
              {tour.nickname}
            </Typography>
          </Link>
        )}
      </TableCell>
      <TableCell>{purpose(tour)}</TableCell>
      <TableCell className={tour.won ? '!text-green-400' : '!text-red-400'}>
        {tour.won ? 'Won' : 'Lost'} {seriesWon}–{seriesLost}
      </TableCell>
      <TableCell>{tour.series.map(([own, other]) => `${String(own)}–${String(other)}`).join(', ')}</TableCell>
    </TableRow>
  );
}

/** A trainer's tours, newest first, scored from their side. */
export default function TrainerTourTable({ tours }: Readonly<{ tours: readonly TrainerTour[] }>): React.JSX.Element {
  const [page, setPage] = useState(0);
  return (
    <>
      <TableContainer>
        <Table size="small" aria-label="Tours">
          <TableHead>
            <TableRow>
              <TableCell>Finished</TableCell>
              <TableCell>Opponent</TableCell>
              <TableCell>For</TableCell>
              <TableCell>Result</TableCell>
              <TableCell>Series</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {tours.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((tour) => (
              <TourRow key={tour.id} tour={tour} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {tours.length > PAGE_SIZE && (
        <TablePagination
          component="div"
          count={tours.length}
          page={page}
          rowsPerPage={PAGE_SIZE}
          rowsPerPageOptions={[PAGE_SIZE]}
          onPageChange={(_, next) => setPage(next)}
        />
      )}
    </>
  );
}
