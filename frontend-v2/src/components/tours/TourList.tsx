import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Alert,
  Box,
  CircularProgress,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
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
import { apiErrorMessage } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import { titleLabels, type TitleKind } from '../title-history/titleHistoryData';
import { fetchRegionNames, fetchTourList, stakes, type TourFilters, type TourListEntry } from './tourViewData';

const PAGE_SIZE = 25;
const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';
const KINDS: readonly TitleKind[] = ['grand_champion', 'champion', 'elite_four'];

function Trainer({ id, name, won }: Readonly<{ id: number; name: string; won: boolean }>): React.JSX.Element {
  return (
    <Link to={`/trainers/${String(id)}`} className={`${LINK_STYLE}${won ? ' font-bold' : ''}`}>
      {name}
    </Link>
  );
}

function TourRow({ tour }: Readonly<{ tour: TourListEntry }>): React.JSX.Element {
  return (
    <TableRow hover>
      <TableCell>
        <Link to={`/tours/${String(tour.id)}`} className={LINK_STYLE}>
          {formatHistoryDate(tour.ends_on ?? tour.starts_on)}
        </Link>
      </TableCell>
      <TableCell>
        <Trainer id={tour.trainer_a_id} name={tour.trainer_a_name} won={tour.winner_id === tour.trainer_a_id} />
        {` ${String(tour.series_a)}–${String(tour.series_b)} `}
        <Trainer id={tour.trainer_b_id} name={tour.trainer_b_name} won={tour.winner_id === tour.trainer_b_id} />
      </TableCell>
      <TableCell>{stakes(tour.title_kind, tour.title_region_name)}</TableCell>
      <TableCell>
        {tour.nickname && (
          <Link to={`/tours/${String(tour.id)}`} className="no-underline text-yellow-400 hover:text-yellow-300">
            {tour.nickname}
          </Link>
        )}
      </TableCell>
    </TableRow>
  );
}

function Filters({
  filters,
  onChange,
}: Readonly<{ filters: TourFilters; onChange: (filters: TourFilters) => void }>): React.JSX.Element {
  const regions = useQuery({ queryKey: ['regions', 'names'], queryFn: fetchRegionNames });
  return (
    <Stack direction="row" gap={2} flexWrap="wrap" alignItems="center">
      <TextField
        select
        size="small"
        label="Host region"
        value={filters.regionId ?? 0}
        sx={{ minWidth: 160 }}
        onChange={(event) => onChange({ ...filters, regionId: Number(event.target.value) || null })}
      >
        <MenuItem value={0}>All</MenuItem>
        {regions.data?.map((region) => (
          <MenuItem key={region.id} value={region.id}>
            {region.name}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        size="small"
        label="Title"
        value={filters.kind ?? 'all'}
        sx={{ minWidth: 160 }}
        onChange={(event) =>
          onChange({ ...filters, kind: KINDS.find((kind) => kind === event.target.value) ?? null })
        }
      >
        <MenuItem value="all">All</MenuItem>
        {KINDS.map((kind) => (
          <MenuItem key={kind} value={kind}>
            {titleLabels[kind]}
          </MenuItem>
        ))}
      </TextField>
      <FormControlLabel
        control={<Switch checked={filters.named} onChange={(_, named) => onChange({ ...filters, named })} />}
        label="Named tours only"
      />
    </Stack>
  );
}

/** Every saved tour, newest first. */
export default function TourList(): React.JSX.Element {
  const [filters, setFilters] = useState<TourFilters>({ regionId: null, kind: null, named: false });
  const [page, setPage] = useState(0);
  const { data, error, isPending } = useQuery({
    queryKey: ['tours', 'browse', filters, page],
    queryFn: () => fetchTourList(filters, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
  return (
    <Box className="p-6">
      <Paper className="p-6">
        <Typography variant="h4" className="!mb-4 text-white">
          Tours
        </Typography>
        <Filters
          filters={filters}
          onChange={(next) => {
            setFilters(next);
            setPage(0);
          }}
        />
        {isPending && <CircularProgress aria-label="Loading tours" />}
        {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
        {data && (
          <>
            <TableContainer>
              <Table size="small" aria-label="Tours" sx={{ mt: 2 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Finished</TableCell>
                    <TableCell>Result</TableCell>
                    <TableCell>For</TableCell>
                    <TableCell>Name</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.tours.map((tour) => (
                    <TourRow key={tour.id} tour={tour} />
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {!data.total && <Typography className="!mt-4 text-gray-400">No tours match.</Typography>}
            <TablePagination
              component="div"
              count={data.total}
              page={page}
              rowsPerPage={PAGE_SIZE}
              rowsPerPageOptions={[PAGE_SIZE]}
              onPageChange={(_, next) => setPage(next)}
            />
          </>
        )}
      </Paper>
    </Box>
  );
}
