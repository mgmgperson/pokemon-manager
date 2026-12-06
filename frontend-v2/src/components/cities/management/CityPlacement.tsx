import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  List, ListItemButton, ListItemText, Paper, Stack, TextField, Typography } from '@mui/material';
import type { BasicRegion } from '../../../types/region';
import { errorMessage, fetchCityPlacements, saveCityPlacements, type CityPlacementReview, type MapPoint } from './cityManagementData';
import usePlacementGuard from './usePlacementGuard';

interface Props { regions: BasicRegion[]; registerGuard: (guard: () => boolean) => void; }

export default function CityPlacement({ regions, registerGuard }: Props): React.JSX.Element {
  const [regionId, setRegionId] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<CityPlacementReview | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [moves, setMoves] = useState<Record<number, MapPoint>>({});
  const [imageReady, setImageReady] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['city-management', 'placements', regionId], queryFn: () => fetchCityPlacements(regionId!),
    enabled: regionId !== null, retry: false, refetchOnWindowFocus: false });
  const changedCount = Object.keys(moves).length;
  const mutation = useMutation({
    mutationFn: () => {
      if (!baseline) throw new Error('Load a region first');
      return saveCityPlacements(baseline, Object.entries(moves).map(([cityId, point]) => ({ cityId: Number(cityId), point })));
    },
    onSuccess: (saved) => {
      setBaseline(saved); setMoves({}); setNeedsRefresh(false); setNotice('City positions saved.');
      queryClient.setQueryData(['city-management', 'placements', saved.region.id], saved);
      void queryClient.invalidateQueries({ predicate: ({ queryKey }) =>
        ['city', 'cities', 'region', 'regions'].includes(String(queryKey[0]))
        || (queryKey[0] === 'city-management' && queryKey[1] !== 'placements') });
    },
    onError: (error) => { if (isAxiosError(error) && error.response?.status === 409) setNeedsRefresh(true); },
  });
  const canLeave = usePlacementGuard(changedCount > 0, mutation.isPending, registerGuard);
  useEffect(() => {
    if (query.data && query.data.region.id === regionId && changedCount === 0) setBaseline(query.data);
  }, [query.data, regionId, changedCount]);
  const cities = useMemo(() => [...(baseline?.cities ?? [])].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id), [baseline]);
  const visibleCities = useMemo(() => cities.filter((city) => city.name.toLowerCase().includes(search.trim().toLowerCase())), [cities, search]);
  const selected = cities.find((city) => city.id === selectedId);
  const selectedPoint = selected && (moves[selected.id] ?? (selected.x_coordinate !== null && selected.y_coordinate !== null
    ? { x: selected.x_coordinate, y: selected.y_coordinate } : null));
  const placeCity = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!selected || !imageReady || mutation.isPending) return;
    const rect = imageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const point = { x: (event.clientX - rect.left) / rect.width, y: 1 - (event.clientY - rect.top) / rect.height };
    if (![point.x, point.y].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) return;
    setMoves((previous) => {
      const next = { ...previous };
      if (point.x === selected.x_coordinate && point.y === selected.y_coordinate) delete next[selected.id];
      else next[selected.id] = point;
      return next;
    });
    mutation.reset(); setNotice(null);
  };
  const refresh = async (): Promise<void> => {
    if (!canLeave()) return;
    const fresh = await query.refetch();
    if (fresh.data && !fresh.error) { setBaseline(fresh.data); setMoves({}); setNeedsRefresh(false); mutation.reset(); setNotice(null); }
  };

  return <>
    <Typography color="text.secondary" sx={{ mb: 2 }}>Select a city, then click the map to stage its position. Location assignments are not changed.</Typography>
    <Autocomplete options={regions} value={regions.find((region) => region.id === regionId) ?? null}
      getOptionLabel={(region) => region.name} isOptionEqualToValue={(a, b) => a.id === b.id} disabled={mutation.isPending}
      onChange={(_event, region) => {
        if (region?.id === regionId || !canLeave()) return;
        setRegionId(region?.id ?? null); setBaseline(null); setMoves({}); setSelectedId(null); setSearch('');
        setImageReady(false); setImageError(false); setNeedsRefresh(false); setNotice(null); mutation.reset();
      }} sx={{ maxWidth: 400, mb: 2 }} renderInput={(params) => <TextField {...params} label="Placement region" />} />
    {regionId === null && <Alert severity="info">Choose a region to place its cities.</Alert>}
    {query.isLoading && <CircularProgress aria-label="Loading city placements" />}
    {query.error && <Alert severity="error" action={<Button onClick={() => void refresh()}>Retry</Button>}>{errorMessage(query.error)}</Alert>}
    {mutation.error && <Alert severity="error" sx={{ mb: 2 }} action={<Button disabled={mutation.isPending} onClick={() => void refresh()}>Refresh and review</Button>}>
      {errorMessage(mutation.error)}. Your staged positions are still here; refreshing discards them after confirmation.
    </Alert>}
    {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}
    {needsRefresh && !mutation.error && <Alert severity="warning" sx={{ mb: 2 }}>Refresh and review the current save before saving these positions.</Alert>}
    {baseline && <>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <Typography sx={{ alignSelf: 'center', mr: 1 }}>{changedCount} unsaved · {cities.length} cities</Typography>
        <Button disabled={!selected || !moves[selected.id] || mutation.isPending} onClick={() => setMoves((previous) => {
          const next = { ...previous }; if (selected) delete next[selected.id]; return next;
        })}>Reset city</Button>
        <Button disabled={!changedCount || mutation.isPending} onClick={() => {
          if (canLeave()) { setMoves({}); mutation.reset(); setNotice(null); }
        }}>Reset all</Button>
        <Button disabled={mutation.isPending || query.isFetching} onClick={() => void refresh()}>Refresh</Button>
        <Button variant="contained" disabled={!changedCount || mutation.isPending || !imageReady || needsRefresh} onClick={() => setConfirmSave(true)}>
          {mutation.isPending ? 'Saving…' : `Save ${changedCount} positions`}
        </Button>
      </Stack>
      {cities.length === 0 && <Alert severity="info">This region has no cities.</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '280px minmax(0, 1fr)' }, gap: 2, alignItems: 'start' }}>
        <Paper sx={{ p: 1 }}>
          <TextField fullWidth label="Search cities" value={search} onChange={(event) => setSearch(event.target.value)} size="small" />
          <List dense sx={{ maxHeight: '65vh', overflow: 'auto' }} aria-label="Cities to place">
            {visibleCities.map((city) => <ListItemButton key={city.id} selected={city.id === selectedId} disabled={mutation.isPending}
              onClick={() => setSelectedId(city.id)}>
              <ListItemText primary={city.name} secondary={moves[city.id] ? 'Unsaved position' : city.x_coordinate === null || city.y_coordinate === null ? 'No position' : `#${city.id}`} />
            </ListItemButton>)}
          </List>
          {cities.length > 0 && !visibleCities.length && <Typography sx={{ p: 1 }}>No matching cities.</Typography>}
        </Paper>
        <Paper sx={{ p: 1, minWidth: 0 }}>
          <Typography sx={{ mb: 1 }}>{selected ? `${selected.name} · ${selectedPoint ? `X ${selectedPoint.x.toFixed(4)} / Y ${selectedPoint.y.toFixed(4)}` : 'No position'}` : 'Select a city to move it.'}</Typography>
          {imageError && <Alert severity="error">Map image unavailable; placement is disabled.</Alert>}
          <Box onClick={placeCity} sx={{ position: 'relative', cursor: selected && imageReady ? 'crosshair' : 'default' }}>
            <img key={baseline.region.id} ref={imageRef} src={`/regions/${baseline.region.name.toLowerCase()}.png`}
              alt={`${baseline.region.name} city placement map`} style={{ width: '100%', display: 'block' }} draggable={false}
              onLoad={() => { setImageReady(true); setImageError(false); }} onError={() => { setImageReady(false); setImageError(true); }} />
            {imageReady && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="City position markers"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
              {cities.map((city) => {
                const point = moves[city.id] ?? { x: city.x_coordinate, y: city.y_coordinate };
                if (point.x === null || point.y === null || ![point.x, point.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) return null;
                return <circle key={city.id} cx={point.x * 100} cy={(1 - point.y) * 100} r={city.id === selectedId ? 0.85 : 0.5}
                  fill={city.id === selectedId ? '#ef4444' : moves[city.id] ? '#fb923c' : '#94a3b8'} stroke="white" strokeWidth={0.15}
                  style={{ pointerEvents: 'auto', cursor: 'pointer' }} onClick={(event) => { event.stopPropagation(); if (!mutation.isPending) setSelectedId(city.id); }}>
                  <title>{city.name}</title>
                </circle>;
              })}
            </svg>}
          </Box>
          <Typography variant="caption">Red: selected · Orange: unsaved · Grey: saved. All cities included. Moving a point does not relink its location.</Typography>
        </Paper>
      </Box>
    </>}
    <Dialog open={confirmSave} onClose={() => setConfirmSave(false)}>
      <DialogTitle>Save {changedCount} city positions?</DialogTitle>
      <DialogContent>Only coordinates in {baseline?.region.name} will change. Names, populations and location assignments stay unchanged.</DialogContent>
      <DialogActions><Button onClick={() => setConfirmSave(false)}>Cancel</Button>
        <Button variant="contained" onClick={() => { setConfirmSave(false); mutation.mutate(); }}>Save positions</Button></DialogActions>
    </Dialog>
  </>;
}
