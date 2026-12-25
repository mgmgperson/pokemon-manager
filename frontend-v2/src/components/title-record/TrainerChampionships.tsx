import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Alert,
  CircularProgress,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Typography,
} from '@mui/material';
import axios from 'axios';
import { API_BASE, apiErrorMessage } from '../../utils/api';
import { badgeLook } from '../badges/badgeLook';

const PAGE_SIZE = 10;
const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';

interface Championship {
  event_id: number;
  label: string;
  badge_code: string;
  last_match: {
    opponent_id: number;
    opponent_name: string;
    won: boolean;
    score: number | null;
    opponent_score: number | null;
  } | null;
}

async function fetchChampionships(trainerId: string): Promise<Championship[]> {
  return (await axios.get<{ data: Championship[] }>(`${API_BASE}/championships/trainers/${trainerId}`)).data.data;
}

const lookOf = ({ badge_code }: Championship) => badgeLook({ code: badge_code, category: 'conference' });

function ChampionshipRow({ championship }: Readonly<{ championship: Championship }>): React.JSX.Element {
  const { event_id, label, last_match: match } = championship;
  const look = lookOf(championship);
  return (
    <TableRow hover>
      <TableCell>
        <Link to={`/tournaments/events/${String(event_id)}`} className={LINK_STYLE}>
          {label}
        </Link>
      </TableCell>
      <TableCell sx={{ color: look.color }}>{look.name}</TableCell>
      <TableCell>
        {match && (
          <>
            {match.won ? 'Beat' : 'Lost to'}{' '}
            <Link to={`/trainers/${String(match.opponent_id)}`} className={LINK_STYLE}>
              {match.opponent_name}
            </Link>
            {match.score !== null && ` ${String(match.score)}–${String(match.opponent_score)}`}
          </>
        )}
      </TableCell>
    </TableRow>
  );
}

function ChampionshipTable({ championships }: Readonly<{ championships: readonly Championship[] }>): React.JSX.Element {
  const [page, setPage] = useState(0);
  if (!championships.length) {
    return <Typography className="!text-gray-400">Never reached the round of 32.</Typography>;
  }
  const won = championships.filter((entry) => entry.badge_code.endsWith('_winner')).length;
  return (
    <>
      <Typography className="!text-gray-400 !mb-2">
        Last 32 or better in {championships.length} {championships.length === 1 ? 'championship' : 'championships'}, won {won}
      </Typography>
      <TableContainer>
        <Table size="small" aria-label="Championships">
          <TableHead>
            <TableRow>
              <TableCell>Championship</TableCell>
              <TableCell>Result</TableCell>
              <TableCell>Last match</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {championships.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((championship) => (
              <ChampionshipRow key={championship.event_id} championship={championship} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {championships.length > PAGE_SIZE && (
        <TablePagination
          component="div"
          count={championships.length}
          page={page}
          rowsPerPage={PAGE_SIZE}
          rowsPerPageOptions={[PAGE_SIZE]}
          onPageChange={(_, next) => setPage(next)}
        />
      )}
    </>
  );
}

/** Every Regional Championship a trainer reached the last 32 of, newest first. */
export default function TrainerChampionships({ trainerId }: Readonly<{ trainerId: string }>): React.JSX.Element {
  const { data, error, isPending } = useQuery({
    queryKey: ['championships', 'trainer', trainerId],
    queryFn: () => fetchChampionships(trainerId),
  });
  return (
    <Paper className="!p-6 !mt-4 !bg-gray-800">
      <Typography variant="h5" className="!text-white !mb-4">
        Championships
      </Typography>
      {isPending && <CircularProgress aria-label="Loading championships" />}
      {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
      {data && <ChampionshipTable key={trainerId} championships={data} />}
    </Paper>
  );
}
