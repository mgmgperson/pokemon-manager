import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Alert, Box, Chip, CircularProgress, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { EventEntrant, TournamentMatch } from '../../types/tournament';
import { apiErrorMessage } from '../../utils/api';
import { fetchEventMatches } from './tournamentEventData';

const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';

interface Standing {
  entrant: EventEntrant;
  won: number;
  lost: number;
  /** Knockouts made less knockouts suffered. */
  difference: number;
  opponents: number[];
}

function standingsOf(entrants: readonly EventEntrant[], matches: readonly TournamentMatch[]): Standing[] {
  const standings = new Map(entrants.map((entrant) => [entrant.id, { entrant, won: 0, lost: 0, difference: 0, opponents: [] as number[] }]));
  for (const { participant_a: a, participant_b: b, winner_id: winner } of matches) {
    for (const [side, other] of [[a, b], [b, a]]) {
      const standing = standings.get(side.id);
      if (!standing) continue;
      standing.opponents.push(other.id);
      if (winner === null) continue;
      if (winner === side.id) standing.won += 1;
      else standing.lost += 1;
      standing.difference += (side.score ?? 0) - (other.score ?? 0);
    }
  }
  return [...standings.values()];
}

const bySeed = (a: Standing, b: Standing): number => (a.entrant.seed ?? 0) - (b.entrant.seed ?? 0);

/** Everyone in a group meets, so a group is a trainer and their opponents. */
function groupsOf(standings: readonly Standing[]): Standing[][] {
  const groups = new Map<number, Standing[]>();
  for (const standing of standings) {
    const key = Math.min(standing.entrant.id, ...standing.opponents);
    groups.set(key, [...(groups.get(key) ?? []), standing]);
  }
  return [...groups.values()]
    .map((group) => group.sort(bySeed))
    .sort(([a], [b]) => bySeed(a, b))
    .map((group) => group.sort((a, b) => b.won - a.won || b.difference - a.difference || bySeed(a, b)));
}

function StandingRow({ standing, through }: { standing: Standing; through: ReadonlySet<number> }): React.JSX.Element {
  const { entrant, won, lost } = standing;
  return (
    <TableRow>
      <TableCell sx={{ width: 60 }}>{entrant.seed ?? ''}</TableCell>
      <TableCell>
        <Link to={`/trainers/${entrant.trainer.id}`} className={LINK_STYLE}>
          {entrant.trainer.name}
        </Link>
      </TableCell>
      <TableCell sx={{ width: 70 }}>
        {won}–{lost}
      </TableCell>
      <TableCell sx={{ width: 90 }}>{through.has(entrant.trainer.id) && <Chip label="Through" size="small" color="success" />}</TableCell>
    </TableRow>
  );
}

function StandingTable({ standings, through }: { standings: readonly Standing[]; through: ReadonlySet<number> }): React.JSX.Element {
  return (
    <Table size="small">
      <TableHead>
        <TableRow>
          <TableCell>Seed</TableCell>
          <TableCell>Trainer</TableCell>
          <TableCell>Won</TableCell>
          <TableCell />
        </TableRow>
      </TableHead>
      <TableBody>
        {standings.map((standing) => (
          <StandingRow key={standing.entrant.id} standing={standing} through={through} />
        ))}
      </TableBody>
    </Table>
  );
}

interface Props {
  eventId: string;
  type: 'swiss' | 'group';
  entrants: readonly EventEntrant[];
  /** Trainers who reached the next stage. */
  through: ReadonlySet<number>;
}

/** Qualifying records, or the group tables. */
export default function EarlyRounds({ eventId, type, entrants, through }: Props): React.JSX.Element {
  const { data: matches, error, isPending } = useQuery({
    queryKey: ['tournament-event', eventId, type],
    queryFn: () => fetchEventMatches(eventId, type),
  });
  if (isPending) return <CircularProgress aria-label="Loading matches" />;
  if (error) return <Alert severity="error">{apiErrorMessage(error)}</Alert>;
  const standings = standingsOf(entrants, matches);
  if (type === 'swiss') {
    // Ordered as the simulation decides who goes through: a round sat out counts as a win, and equal
    // records are split by how much their opponents won.
    const rounds = Math.max(0, ...standings.map(({ won, lost }) => won + lost));
    const winsOf = new Map(standings.map(({ entrant, lost }) => [entrant.id, rounds - lost]));
    const opponentWins = ({ opponents }: Standing): number => opponents.reduce((total, id) => total + (winsOf.get(id) ?? 0), 0);
    const best = standings.sort((a, b) => a.lost - b.lost || opponentWins(b) - opponentWins(a) || bySeed(a, b));
    return (
      <Paper className="p-4">
        <StandingTable standings={best} through={through} />
      </Paper>
    );
  }
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: 2 }}>
      {groupsOf(standings).map((group, index) => (
        <Paper key={group[0].entrant.id} className="p-4">
          <Typography className="text-white">Group {index + 1}</Typography>
          <StandingTable standings={group} through={through} />
        </Paper>
      ))}
    </Box>
  );
}
