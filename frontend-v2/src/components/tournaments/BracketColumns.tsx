import { Box, Stack, Typography } from '@mui/material';

const ROUND_NAMES: Record<number, string> = { 16: 'Round of 32', 8: 'Round of 16', 4: 'Quarterfinals', 2: 'Semifinals', 1: 'Final' };

interface Props<T> {
  /** The first round first; matches 0 and 1 of a round lead to match 0 of the next. */
  rounds: readonly (readonly T[])[];
  renderMatch: (match: T) => React.ReactNode;
}

/** A knockout bracket, one column a round. `renderMatch` sets each match's key. */
export default function BracketColumns<T>({ rounds, renderMatch }: Readonly<Props<T>>): React.JSX.Element {
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Stack direction="row" gap={2} sx={{ minWidth: 1050 }}>
        {rounds.map((round) => (
          <Stack key={round.length} sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary">
              {ROUND_NAMES[round.length] ?? `Round of ${String(round.length * 2)}`}
            </Typography>
            <Stack justifyContent="space-around" sx={{ flex: 1 }} gap={0.5}>
              {round.map(renderMatch)}
            </Stack>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
