import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Alert, Box, Button, LinearProgress, Link, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TablePagination,
  TableRow, TableSortLabel, TextField, Typography,
} from '@mui/material';
import { cityLabel, fetchStadiumCities, stadiumCitiesKey, stadiumError, stadiumLabel, type StadiumCityQuery } from './stadiumData';

export default function RegionStadiums({ regionId }: { readonly regionId: number }): React.JSX.Element {
  const [options, setOptions] = useState<Omit<StadiumCityQuery, 'regionId'>>({
    page: 1, pageSize: 25, search: '', availability: 'all', sort: 'population', direction: 'desc',
  });
  const input = { ...options, regionId };
  const cities = useQuery({ queryKey: [...stadiumCitiesKey, input], queryFn: () => fetchStadiumCities(input), placeholderData: keepPreviousData });
  const changeSort = (sort: 'name' | 'population'): void => {
    const direction = options.sort === sort && options.direction === 'desc' ? 'asc' : 'desc';
    setOptions({ ...options, sort, direction, page: 1 });
  };

  return (
    <Paper sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} justifyContent="space-between" sx={{ mb: 2 }}>
        <Typography variant="h5" component="h2">Stadiums by city</Typography>
        <Button component={RouterLink} to={`/add_stadium?regionId=${regionId}`} variant="contained">Add stadium</Button>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} sx={{ mb: 2 }}>
        <TextField label="Search city or stadium" size="small" value={options.search} sx={{ flex: 1 }}
          onChange={event => { setOptions({ ...options, search: event.target.value, page: 1 }); }} />
        <TextField select label="Stadium coverage" size="small" value={options.availability} sx={{ minWidth: 190 }}
          onChange={event => {
            const availability = event.target.value;
            if (availability === 'all' || availability === 'with' || availability === 'without') {
              setOptions({ ...options, availability, page: 1 });
            }
          }}>
          <MenuItem value="all">All cities</MenuItem>
          <MenuItem value="with">With stadiums</MenuItem>
          <MenuItem value="without">Without stadiums</MenuItem>
        </TextField>
      </Stack>
      {cities.isFetching && <LinearProgress aria-label="Loading stadium coverage" />}
      {cities.isError && <Alert severity="error" action={<Button onClick={() => { void cities.refetch(); }}>Retry</Button>}>{stadiumError(cities.error)}</Alert>}
      {cities.data && (
        <>
          <TableContainer>
            <Table size="small" aria-label="City stadium coverage">
              <TableHead><TableRow>
                <TableCell sortDirection={options.sort === 'name' ? options.direction : false}>
                  <TableSortLabel active={options.sort === 'name'} direction={options.direction} onClick={() => { changeSort('name'); }}>City</TableSortLabel>
                </TableCell>
                <TableCell align="right" sortDirection={options.sort === 'population' ? options.direction : false}>
                  <TableSortLabel active={options.sort === 'population'} direction={options.direction} onClick={() => { changeSort('population'); }}>Population</TableSortLabel>
                </TableCell>
                <TableCell align="right">Stadium count</TableCell><TableCell>Stadiums (seats)</TableCell><TableCell />
              </TableRow></TableHead>
              <TableBody>
                {cities.data.cities.map(city => (
                  <TableRow key={city.id}>
                    <TableCell><Link component={RouterLink} to={`/cities/${city.id}`}>{cityLabel(city)}</Link></TableCell>
                    <TableCell align="right">{city.population?.toLocaleString() ?? '—'}</TableCell>
                    <TableCell align="right">{city.stadiums.length}</TableCell>
                    <TableCell>{city.stadiums.map(stadiumLabel).join(' · ') || 'None'}</TableCell>
                    <TableCell><Button component={RouterLink} to={`/add_stadium?regionId=${regionId}&cityId=${city.id}`} aria-label={`Add stadium in ${cityLabel(city)}`}>Add</Button></TableCell>
                  </TableRow>
                ))}
                {cities.data.cities.length === 0 && <TableRow><TableCell colSpan={5}>No cities match these filters.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={cities.data.total} page={options.page - 1} rowsPerPage={options.pageSize} rowsPerPageOptions={[25, 50, 100]}
            onPageChange={(_, page) => { setOptions({ ...options, page: page + 1 }); }}
            onRowsPerPageChange={event => { setOptions({ ...options, pageSize: Number(event.target.value), page: 1 }); }} />
        </>
      )}
      {!cities.data && !cities.isError && <Box sx={{ py: 3 }}>Loading cities…</Box>}
    </Paper>
  );
}
