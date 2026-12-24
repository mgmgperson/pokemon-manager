import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, ButtonBase, Stack, Tooltip, Typography } from '@mui/material';
import { titleError } from '../titleHistoryData';
import BatchChallengerPicker from '../tours/BatchChallengerPicker';
import { fetchEntrantOptions, placeEntrant, type BracketMatch, type Edition } from './championshipData';

const ROUND_NAMES = ['Round of 32', 'Round of 16', 'Quarterfinals', 'Semifinals', 'Final'];

interface Props {
  edition: Edition;
  /** Drafted into a clashing championship. */
  taken: ReadonlySet<number>;
  /** Every championship in the draft. */
  draftedIds: readonly number[];
  disabled: boolean;
  onChange: (edition: Edition) => void;
}

interface MatchProps {
  match: BracketMatch;
  edition: Edition;
  selected: number | null;
  onSelect: (place: number) => void;
}

function MatchCard({ match, edition, selected, onSelect }: Readonly<MatchProps>) {
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
      {[match.a, match.b].map((place) => {
        const entrant = edition.entrants[place];
        const won = match.winner === place;
        const outsider = entrant.region_id !== edition.region_id;
        return (
          <Tooltip key={place} title={`${entrant.region} · ${entrant.reason}`} placement="right">
            <ButtonBase
              onClick={() => onSelect(place)}
              aria-pressed={selected === place}
              sx={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 1,
                width: '100%',
                px: 1,
                py: 0.25,
                bgcolor: selected === place ? 'action.selected' : undefined,
              }}
            >
              <Typography variant="body2" noWrap fontWeight={won ? 700 : 400} color={won ? 'text.primary' : 'text.secondary'}>
                {entrant.name}
                {outsider && (
                  <Typography component="span" variant="caption" color="info.main">
                    {' '}
                    {entrant.region}
                  </Typography>
                )}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {String(won ? 6 : match.loser_score)}
              </Typography>
            </ButtonBase>
          </Tooltip>
        );
      })}
    </Box>
  );
}

/** One championship from the round of 32 to the final; pick a name to put someone else there. */
export default function ChampionshipBracket({ edition, taken, draftedIds, disabled, onChange }: Readonly<Props>): React.JSX.Element {
  const [selected, setSelected] = useState<number | null>(null);
  const options = useQuery({
    queryKey: ['championships', 'options', edition.event_id, draftedIds],
    queryFn: () => fetchEntrantOptions(edition.event_id, draftedIds),
    enabled: selected !== null,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const available = useMemo(() => {
    const inside = new Set(edition.entrants.map((entry) => entry.id));
    const others = (options.data ?? []).filter((entry) => !inside.has(entry.id) && !taken.has(entry.id));
    const movable = edition.entrants.filter((entry) => !edition.fixed_ids.includes(entry.id));
    return [...others, ...movable];
  }, [options.data, edition, taken]);
  const choices = useMemo(
    () => available.map((entry) => ({ ...entry, reason: `${entry.region} · ${entry.reason}` })),
    [available],
  );
  const current = selected === null ? null : edition.entrants[selected];
  const fixed = current !== null && edition.fixed_ids.includes(current.id);

  function replace(id: number | undefined): void {
    const next = available.find((entry) => entry.id === id);
    if (selected === null || !next) return;
    onChange(placeEntrant(edition, selected, next));
    setSelected(null);
  }

  return (
    <Stack spacing={1}>
      {current && fixed && (
        <Alert severity="info" onClose={() => setSelected(null)}>
          {current.id === edition.winner_id ? `${current.name} is the saved winner` : `${current.name} is in your notes for this one`}, so they stay.
        </Alert>
      )}
      {current && !fixed && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <Typography variant="body2">Put someone else in {current.name}&apos;s place:</Typography>
          <BatchChallengerPicker
            value={current}
            suggestions={[]}
            valid={choices}
            holder={null}
            disabled={disabled || options.isPending}
            onChange={(person) => replace(person?.id)}
          />
          <Button size="small" onClick={() => setSelected(null)}>
            Cancel
          </Button>
          <Typography variant="caption" color="text.secondary">
            Someone already in this bracket trades places.
          </Typography>
        </Stack>
      )}
      {options.error && <Alert severity="error">{titleError(options.error)}</Alert>}
      <Box sx={{ overflowX: 'auto' }}>
        <Stack direction="row" gap={2} sx={{ minWidth: 1050 }}>
          {edition.rounds.map((round, index) => (
            <Stack key={ROUND_NAMES[index]} sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary">
                {ROUND_NAMES[index]}
              </Typography>
              <Stack justifyContent="space-around" sx={{ flex: 1 }} gap={0.5}>
                {round.map((match) => (
                  <MatchCard key={match.a} match={match} edition={edition} selected={selected} onSelect={setSelected} />
                ))}
              </Stack>
            </Stack>
          ))}
        </Stack>
      </Box>
    </Stack>
  );
}
