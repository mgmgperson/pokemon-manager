import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import { fetchTourPage, type TourContext } from './tourData';

interface Props {
  regions: TourContext['regions'];
  /** Opens a saved tour by id, or a new proposal for null. */
  onOpen: (id: number | null) => void;
}

/** Saved tours, filtered and paged, with the entry point for a new proposal. */
export default function SavedTourList({ regions, onOpen }: Readonly<Props>): React.JSX.Element {
  const [page, setPage] = useState(0);
  const [region, setRegion] = useState<number | null>(null);
  const [purpose, setPurpose] = useState('');
  const [kind, setKind] = useState('');
  const saved = useQuery({
    queryKey: ['tours', 'list', page, region, purpose, kind],
    queryFn: () => fetchTourPage(page, region, purpose, kind),
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Stack direction="row" gap={2} flexWrap="wrap">
          <Button onClick={() => onOpen(null)}>New tour proposal</Button>
          <TextField
            select
            size="small"
            label="Saved tours: host region"
            value={region ?? ''}
            onChange={(event) => {
              setRegion(event.target.value === '' ? null : Number(event.target.value));
              setPage(0);
            }}
          >
            <MenuItem value="">All</MenuItem>
            {regions.map((region) => (
              <MenuItem key={region.id} value={region.id}>
                {region.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Purpose"
            value={purpose}
            onChange={(event) => {
              setPurpose(event.target.value);
              setPage(0);
            }}
          >
            <MenuItem value="">All</MenuItem>
            <MenuItem value="title">Title</MenuItem>
            <MenuItem value="friendly">Friendly</MenuItem>
          </TextField>
          <TextField
            select
            size="small"
            label="Contested title"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
              setPage(0);
            }}
          >
            <MenuItem value="">All</MenuItem>
            <MenuItem value="elite_four">Elite Four</MenuItem>
            <MenuItem value="champion">Champion</MenuItem>
            <MenuItem value="grand_champion">Grand Champion</MenuItem>
          </TextField>
        </Stack>
        {saved.isPending && <CircularProgress aria-label="Loading saved tours" />}
        {saved.error && (
          <Alert
            severity="error"
            action={<Button onClick={() => void saved.refetch()}>Retry</Button>}
          >
            {titleError(saved.error)}
          </Alert>
        )}
        <TableContainer>
          <Table size="small" aria-label="Saved historical tours">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Participants</TableCell>
                <TableCell>Purpose / status</TableCell>
                <TableCell>Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {saved.data?.tours.map((tour) => (
                <TableRow key={tour.id}>
                  <TableCell>{tour.starts_on}</TableCell>
                  <TableCell>
                    {tour.trainer_a_name} vs. {tour.trainer_b_name}
                  </TableCell>
                  <TableCell>
                    {tour.purpose} · {tour.status}
                  </TableCell>
                  <TableCell>
                    <Button onClick={() => onOpen(tour.id)}>Open #{tour.id}</Button>
                  </TableCell>
                </TableRow>
              ))}
              {saved.data && !saved.data.tours.length && (
                <TableRow>
                  <TableCell colSpan={4}>
                    No saved tours here. Proposals are not automatically added to history.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={saved.data?.total ?? 0}
          page={page}
          rowsPerPage={10}
          rowsPerPageOptions={[10]}
          onPageChange={(_, page) => setPage(page)}
        />
      </Stack>
    </Paper>
  );
}
