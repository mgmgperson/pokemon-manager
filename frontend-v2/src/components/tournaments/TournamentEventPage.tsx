import { useState } from 'react';
import { skipToken, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Paper, Tab, Tabs, Typography } from '@mui/material';
import type { EventEntrant, MatchSide, TournamentEventDetail, TournamentMatch } from '../../types/tournament';
import { apiErrorMessage } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import BracketColumns from './BracketColumns';
import EarlyRounds from './EarlyRounds';
import { fetchEvent, fetchEventMatches, type StageType } from './tournamentEventData';

const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';

const useKnockoutMatches = (eventId: string): UseQueryResult<TournamentMatch[]> =>
  useQuery({ queryKey: ['tournament-event', eventId, 'single_elim'], queryFn: () => fetchEventMatches(eventId, 'single_elim') });

/** Knockout matches by round, the final last. */
function knockoutRounds(matches: readonly TournamentMatch[]): TournamentMatch[][] {
  const rounds = new Map<number, TournamentMatch[]>();
  for (const match of matches) {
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

function EventHeader({ eventId, event }: Readonly<{ eventId: string; event: TournamentEventDetail }>): React.JSX.Element {
  const { data: matches } = useKnockoutMatches(eventId);
  const [final] = knockoutRounds(matches ?? []).find((round) => round.length === 1) ?? [];
  const sides = final?.winner_id ? [final.participant_a, final.participant_b] : [];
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
      <Typography className="text-gray-400">
        {formatHistoryDate(event.start_date)}
        {event.end_date !== event.start_date && ` – ${formatHistoryDate(event.end_date)}`}
      </Typography>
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

function Knockout({ eventId, event }: Readonly<{ eventId: string; event: TournamentEventDetail }>): React.JSX.Element {
  const { data: matches, error, isPending } = useKnockoutMatches(eventId);
  if (isPending) return <CircularProgress aria-label="Loading bracket" />;
  if (error) return <Alert severity="error">{apiErrorMessage(error)}</Alert>;
  const rounds = knockoutRounds(matches);
  if (rounds.length === 0) return <Alert severity="info">No bracket is saved for this one yet.</Alert>;
  return (
    <Paper className="p-4">
      <BracketColumns
        rounds={rounds}
        renderMatch={(match) => (
          <Box key={match.id} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
            {[match.participant_a, match.participant_b].map((side) => (
              <Side key={side.id} side={side} won={side.id === match.winner_id} regionId={event.region_id} />
            ))}
          </Box>
        )}
      />
    </Paper>
  );
}

const STAGE_NAMES: Record<StageType, string> = { single_elim: 'Knockout', group: 'Groups', swiss: 'Qualifying' };

/** The stages of a simulated championship, the latest first. Saved ones have only a bracket. */
function Stages({ eventId, event }: Readonly<{ eventId: string; event: TournamentEventDetail }>): React.JSX.Element {
  const [chosen, setChosen] = useState<StageType | null>(null);
  const played = (['single_elim', 'group', 'swiss'] as const).filter((type) => event.stages.some((stage) => stage.stage_type === type));
  const shown = chosen ?? played[0] ?? 'single_elim';
  const entrantsOf = (type: StageType): EventEntrant[] => {
    const stage = event.stages.find((candidate) => candidate.stage_type === type);
    return event.participants.filter((entrant) => entrant.stage_event_id === stage?.id);
  };
  const through = new Set(entrantsOf(shown === 'swiss' ? 'group' : 'single_elim').map(({ trainer }) => trainer.id));
  return (
    <>
      {played.length > 1 && (
        <Tabs value={shown} onChange={(_, type: StageType) => setChosen(type)} sx={{ mb: 2 }}>
          {played.map((type) => (
            <Tab key={type} value={type} label={STAGE_NAMES[type]} />
          ))}
        </Tabs>
      )}
      {shown === 'single_elim' ? (
        <Knockout eventId={eventId} event={event} />
      ) : (
        <EarlyRounds key={shown} eventId={eventId} type={shown} entrants={entrantsOf(shown)} through={through} />
      )}
    </>
  );
}

/** One edition of a tournament with its rounds. */
export default function TournamentEventPage(): React.JSX.Element {
  const { eventId } = useParams<{ eventId: string }>();
  const { data: event, error, isPending } = useQuery({
    queryKey: ['tournament-event', eventId],
    queryFn: eventId ? () => fetchEvent(eventId) : skipToken,
  });
  return (
    <Box className="p-6">
      {isPending && <CircularProgress aria-label="Loading tournament" />}
      {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
      {event && eventId && (
        <>
          <EventHeader eventId={eventId} event={event} />
          <Stages key={eventId} eventId={eventId} event={event} />
        </>
      )}
    </Box>
  );
}
