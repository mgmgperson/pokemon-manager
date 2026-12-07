import {
  Alert,
  Button,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Typography,
} from '@mui/material';
import type { MatchupCandidate, MatchupPage } from './tourData';

interface Props {
  matchups: MatchupPage;
  page: number;
  disabled: boolean;
  onPick: (role: 'a' | 'b', candidate: MatchupCandidate) => void;
  onPage: (page: number) => void;
}

/** Dated incumbents (for A) and evidenced challengers (for B) from one lookup page. */
export default function MatchupResults({
  matchups,
  page,
  disabled,
  onPick,
  onPage,
}: Readonly<Props>): React.JSX.Element {
  return (
    <>
      {matchups.warnings.map((warning) => (
        <Alert severity="info" key={warning}>
          {warning}
        </Alert>
      ))}
      {matchups.incumbents.map((candidate) => (
        <Stack direction="row" gap={1} flexWrap="wrap" key={candidate.id}>
          <Typography>
            {candidate.uncertain ? 'Possible incumbent' : 'Historical incumbent'}: {candidate.name}{' '}
            (#{candidate.id}) · {candidate.reasons.join(' · ')}
          </Typography>
          <Button disabled={disabled} onClick={() => onPick('a', candidate)}>
            Use as A
          </Button>
        </Stack>
      ))}
      <TableContainer>
        <Table size="small" aria-label="Historical matchup suggestions">
          <TableHead>
            <TableRow>
              <TableCell>Candidate</TableCell>
              <TableCell>Age at lookup</TableCell>
              <TableCell>Evidence</TableCell>
              <TableCell>Choose</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {matchups.candidates.map((candidate) => (
              <TableRow key={candidate.id}>
                <TableCell>
                  {candidate.name} (#{candidate.id})
                </TableCell>
                <TableCell>{candidate.age ?? 'Unknown'}</TableCell>
                <TableCell>{candidate.reasons.join(' · ')}</TableCell>
                <TableCell>
                  <Button disabled={disabled} onClick={() => onPick('b', candidate)}>
                    {candidate.uncertain ? 'Confirm ordering / use as B' : 'Use as B'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!matchups.candidates.length && (
              <TableRow>
                <TableCell colSpan={4}>
                  No evidenced candidates at this date. Add reviewed source context or pick
                  identities manually; no missing participants were invented.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination
        component="div"
        count={matchups.total}
        page={page}
        rowsPerPage={10}
        rowsPerPageOptions={[10]}
        onPageChange={(_, next) => onPage(next)}
      />
    </>
  );
}
