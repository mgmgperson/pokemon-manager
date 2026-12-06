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
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import { fetchTourContext, fetchTourPage } from './tourData';
import TourWorkspace from './TourWorkspace';

export default function TourWorkbench(): React.JSX.Element {
  const [id, setId] = useState<number | null>(null),
    [page, setPage] = useState(0),
    [region, setRegion] = useState<number | null>(null),
    [dirty, setDirty] = useState(false);
  const [purpose, setPurpose] = useState(''),
    [kind, setKind] = useState('');
  const context = useQuery({
    queryKey: ['tours', 'context', id],
    queryFn: () => fetchTourContext(id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const saved = useQuery({
    queryKey: ['tours', 'list', page, region, purpose, kind],
    queryFn: () => fetchTourPage(page, region, purpose, kind),
    retry: false,
    refetchOnWindowFocus: false,
  });
  function open(next: number | null): void {
    if (next === id) return;
    if (
      dirty &&
      !window.confirm(
        'Switch tours? Generated proposals are retained locally, but unsent generation inputs are not. Export JSON to keep a portable draft.',
      )
    )
      return;
    setDirty(false);
    setId(next);
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Tour results & calendar
      </Typography>
      <Paper sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" gap={2} flexWrap="wrap">
            <Button onClick={() => open(null)}>New tour proposal</Button>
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
              {context.data?.regions.map((region) => (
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
              <MenuItem value="cup">Cup</MenuItem>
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
                      <Button onClick={() => open(tour.id!)}>Open #{tour.id}</Button>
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
      {context.isPending && <CircularProgress aria-label="Loading tour context" />}
      {context.error && (
        <Alert
          severity="error"
          action={<Button onClick={() => void context.refetch()}>Retry</Button>}
        >
          {titleError(context.error)}. Select a save first if needed.
        </Alert>
      )}
      {context.data && !context.error && (
        <TourWorkspace
          key={`${context.data.saveKey}:${id ?? 'new'}`}
          context={context.data}
          onDirty={setDirty}
          onOpen={open}
          onRefresh={async () => {
            const refreshed = await context.refetch();
            if (refreshed.error || !refreshed.data)
              throw refreshed.error ?? new Error('Cannot refresh tour context');
            return refreshed.data;
          }}
        />
      )}
    </Stack>
  );
}
