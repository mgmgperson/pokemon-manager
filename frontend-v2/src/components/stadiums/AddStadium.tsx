import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Autocomplete, Box, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { pokemonTypes } from '../../types/pokemon';
import {
  cityLabel, createStadium, fetchStadiumCities, fetchStadiumRegions, parseCapacity,
  positiveId, stadiumCitiesKey, stadiumError, type StadiumCity,
} from './stadiumData';

function useStadiumCities(regionId: number | undefined, cityId: number | undefined) {
  const [search, setSearch] = useState('');
  const input = { regionId: regionId ?? 0, page: 1, pageSize: 50, search };
  const cities = useQuery({
    queryKey: [...stadiumCitiesKey, input],
    queryFn: regionId ? () => fetchStadiumCities(input) : skipToken,
  });
  const selectedInput = { regionId: regionId ?? 0, page: 1, pageSize: 1, cityId };
  const selected = useQuery({
    queryKey: [...stadiumCitiesKey, selectedInput],
    queryFn: regionId && cityId ? () => fetchStadiumCities(selectedInput) : skipToken,
  });
  const city = selected.data?.cities[0] ?? null;
  const cityOptions = cities.data?.cities ?? [];
  const options = city && !cityOptions.some(option => option.id === city.id) ? [city, ...cityOptions] : cityOptions;
  const retry = (): void => {
    void cities.refetch();
    if (cityId) void selected.refetch();
  };
  const missingCity = Boolean(cityId) && selected.isSuccess && !city;
  return { city, options, cities, selected, missingCity, setSearch, retry };
}

export default function AddStadium(): React.JSX.Element {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [form, setForm] = useState({
    regionId: positiveId(params.get('regionId')), cityId: positiveId(params.get('cityId')),
    name: '', type: '', capacity: '',
  });
  const [validation, setValidation] = useState<string | null>(null);
  const regions = useQuery({ queryKey: ['stadium-regions'], queryFn: fetchStadiumRegions });
  const { city, options, cities, selected, missingCity, setSearch, retry } = useStadiumCities(form.regionId, form.cityId);
  const returnPath = form.regionId ? `/regions/${form.regionId}?tab=stadiums` : '/regions';
  const save = useMutation({
    mutationFn: createStadium,
    onSuccess: async (_, submitted) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: stadiumCitiesKey }),
        client.invalidateQueries({ queryKey: ['city', String(submitted.cityId)] }),
        client.invalidateQueries({ queryKey: ['region', String(submitted.region_id)] }),
        client.invalidateQueries({ queryKey: ['tours'] }),
      ]);
      void navigate(`/regions/${submitted.region_id}?tab=stadiums`);
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    try {
      if (!form.regionId || !city || city.id !== form.cityId) throw new Error('Choose a region and a city before saving.');
      if (!form.name.trim()) throw new Error('Enter a stadium name.');
      const capacity = parseCapacity(form.capacity);
      setValidation(null);
      save.mutate({ cityId: city.id, region_id: form.regionId, name: form.name.trim(), type: form.type || null, capacity });
    } catch (error) {
      setValidation(stadiumError(error));
    }
  };

  return (
    <Box sx={{ p: 3, maxWidth: 760 }}>
      <Paper sx={{ p: 3 }}>
        <Typography variant="h4" component="h1" sx={{ mb: 1 }}>Add stadium</Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>Adds one venue. Existing stadiums and tour stops stay unchanged.</Typography>
        <Box component="form" onSubmit={submit}>
          <Stack gap={2}>
            {regions.isError && <Alert severity="error" action={<Button onClick={() => { void regions.refetch(); }}>Retry</Button>}>{stadiumError(regions.error)}</Alert>}
            <TextField select required label="Region" value={form.regionId ?? ''} disabled={save.isPending || regions.isPending}
              onChange={event => {
                setForm({ ...form, regionId: positiveId(event.target.value), cityId: undefined });
                setSearch('');
              }}>
              {(regions.data ?? []).map(region => <MenuItem key={region.id} value={region.id}>{region.name}</MenuItem>)}
            </TextField>
            <Autocomplete<StadiumCity> options={options} value={city} getOptionLabel={cityLabel}
              isOptionEqualToValue={(option, value) => option.id === value.id} filterOptions={available => available}
              disabled={!form.regionId || save.isPending} loading={cities.isFetching || selected.isFetching}
              onChange={(_, value) => { setForm({ ...form, cityId: value?.id }); }}
              onInputChange={(_, value, reason) => { if (reason === 'input' || reason === 'clear') setSearch(value); }}
              noOptionsText="No matching cities"
              renderInput={field => <TextField {...field} label="City" required helperText="Search by city name to find more cities." />} />
            {(cities.isError || selected.isError) && <Alert severity="error" action={<Button onClick={retry}>Retry</Button>}>{stadiumError(cities.error ?? selected.error)}</Alert>}
            {missingCity && <Alert severity="warning">The preselected city is not in this region. Choose another city.</Alert>}
            {city && <Typography variant="body2" color="text.secondary">{cityLabel(city)}: {city.stadiums.length} existing stadiums · Population: {city.population?.toLocaleString() ?? 'unknown'}</Typography>}
            <TextField required label="Stadium name" value={form.name} disabled={save.isPending} slotProps={{ htmlInput: { maxLength: 200 } }}
              onChange={event => { setForm({ ...form, name: event.target.value }); }} />
            <TextField select label="Type theme (optional)" value={form.type} disabled={save.isPending}
              onChange={event => { setForm({ ...form, type: event.target.value }); }}>
              <MenuItem value="">None</MenuItem>
              {pokemonTypes.map(type => <MenuItem key={type} value={type}>{type}</MenuItem>)}
            </TextField>
            <TextField label="Capacity (seats)" type="number" value={form.capacity} disabled={save.isPending}
              slotProps={{ htmlInput: { min: 0, step: 1 } }} helperText="Leave blank if unknown. Zero is allowed."
              onChange={event => { setForm({ ...form, capacity: event.target.value }); }} />
            {(validation ?? save.isError) && <Alert severity="error">{validation ?? stadiumError(save.error)}</Alert>}
            <Stack direction="row" gap={2}>
              <Button type="submit" variant="contained" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Add stadium'}</Button>
              <Button disabled={save.isPending} onClick={() => { void navigate(returnPath); }}>Cancel</Button>
            </Stack>
          </Stack>
        </Box>
      </Paper>
    </Box>
  );
}
