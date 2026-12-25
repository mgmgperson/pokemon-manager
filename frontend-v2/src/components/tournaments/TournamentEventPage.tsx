import { skipToken, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Paper, Typography } from '@mui/material';
import axios from 'axios';
import type { MatchSide, TournamentEventDetail, TournamentMatch } from '../../types/tournament';
import { API_BASE, apiErrorMessage } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import BracketColumns from './BracketColumns';

const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';

async function fetchEvent(eventId: string): Promise<{ event: TournamentEventDetail; matches: TournamentMatch[] }> {
  const url = `${API_BASE}/tournaments/events/${eventId}`;
  const [event, matches] = await Promise.all([
    axios.get<{ data: TournamentEventDetail }>(url),
    axios.get<{ data: TournamentMatch[] }>(`${url}/matches`),
  ]);
  return { event: event.data.data, matches: matches.data.data };
}

/** Knockout matches by round, the final last. */
function knockoutRounds(matches: readonly TournamentMatch[]): TournamentMatch[][] {
  const rounds = new Map<number, TournamentMatch[]>();
  for (const match of matches.filter(({ stage }) => stage.type === 'single_elim')) {
    rounds.set(match.stage.seq, [...(rounds.get(match.stage.seq) ?? []), match]);
  }
  return [...rounds].sort(([a], [b]) => a - b).map(([, round]) => round);
}

function Side({ side, won, regionId }: Readonly<{ side: MatchSide; won: boolean; regionId: number | null }>): React.JSX.Element {
  const { trainer, score } = side;
  const visitor = regionId !== null && trainer.region !== null && trainer.region.id !== regionId;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, px: 1, py: 0.25 }}>
      <Typography variant="body2" noWrap fontWeight={won ? 700 : 400}>
        <Link
          to={`/trainers/${String(trainer.id)}`}
          className={`no-underline hover:text-blue-300 ${won ? 'text-white' : 'text-gray-400'}`}
        >
          {trainer.name}
        </Link>
        {visitor && (
          <Typography component="span" variant="caption" color="info.main">
            {' '}
            {trainer.region?.name}
          </Typography>
        )}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {score ?? ''}
      </Typography>
    </Box>
  );
}

function EventHeader({ event, final }: Readonly<{ event: TournamentEventDetail; final: TournamentMatch | undefined }>): React.JSX.Element {
  const sides = final ? [final.participant_a, final.participant_b] : [];
  const winner = sides.find((side) => side.id === final?.winner_id);
  const finalist = sides.find((side) => side.id !== final?.winner_id);
  return (
    <Paper className="p-6 mb-6">
      <Link to={`/tournaments/${String(event.template_id)}?tab=events`} className={LINK_STYLE}>
        All {event.tournament_name} editions
      </Link>
      <Typography variant="h4" className="text-white">
        {event.edition_label ?? event.tournament_name}
      </Typography>
      <Typography className="text-gray-400">{formatHistoryDate(event.start_date)}</Typography>
      {winner && finalist && (
        <Typography className="!mt-2 text-white">
          <Link to={`/trainers/${String(winner.trainer.id)}`} className="no-underline text-yellow-400 hover:text-yellow-300">
            {winner.trainer.name}
          </Link>{' '}
          beat{' '}
          <Link to={`/trainers/${String(finalist.trainer.id)}`} className={LINK_STYLE}>
            {finalist.trainer.name}
          </Link>{' '}
          {winner.score}–{finalist.score} in the final
        </Typography>
      )}
    </Paper>
  );
}

/** One edition of a tournament with its bracket. */
export default function TournamentEventPage(): React.JSX.Element {
  const { eventId } = useParams<{ eventId: string }>();
  const { data, error, isPending } = useQuery({
    queryKey: ['tournament-event', eventId],
    queryFn: eventId ? () => fetchEvent(eventId) : skipToken,
  });
  const rounds = knockoutRounds(data?.matches ?? []);
  return (
    <Box className="p-6">
      {isPending && <CircularProgress aria-label="Loading bracket" />}
      {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
      {data && (
        <>
          <EventHeader event={data.event} final={rounds[rounds.length - 1]?.[0]} />
          {rounds.length === 0 ? (
            <Alert severity="info">No bracket is saved for this one yet.</Alert>
          ) : (
            <Paper className="p-4">
              <BracketColumns
                rounds={rounds}
                renderMatch={(match) => (
                  <Box key={match.id} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
                    {[match.participant_a, match.participant_b].map((side) => (
                      <Side key={side.id} side={side} won={side.id === match.winner_id} regionId={data.event.region_id} />
                    ))}
                  </Box>
                )}
              />
            </Paper>
          )}
        </>
      )}
    </Box>
  );
}
