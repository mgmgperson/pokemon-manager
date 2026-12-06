import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Autocomplete, Box, Button, CircularProgress, TextField, Typography } from '@mui/material';
import { errorMessage, fetchRegions } from '../../cities/management/cityManagementData';
import { fetchAuthoringContext } from './locationAuthoringData';
import LocationWorkspace from './LocationWorkspace';

export default function LocationManagement(): React.JSX.Element {
  const [regionId, setRegionId] = useState<number | null>(null);
  const regions = useQuery({ queryKey: ['location-management', 'regions'], queryFn: fetchRegions, retry: false });
  const context = useQuery({ queryKey: ['location-management', regionId], queryFn: () => fetchAuthoringContext(regionId!),
    enabled: regionId !== null, retry: false, refetchOnWindowFocus: false });
  return <Box sx={{ p: 3 }}>
    <Typography variant="h4" gutterBottom>Location Management</Typography>
    <Typography color="text.secondary" sx={{ mb: 2 }}>Draw locations first, then name and weight them. Drafts stay local until you preview and explicitly confirm creation.</Typography>
    <Autocomplete options={regions.data ?? []} value={regions.data?.find(region => region.id === regionId) ?? null}
      getOptionLabel={region => region.name} isOptionEqualToValue={(a, b) => a.id === b.id} sx={{ maxWidth: 400, mb: 2 }}
      onChange={(_, region) => setRegionId(region?.id ?? null)} renderInput={params => <TextField {...params} label="Region" />} />
    {(regions.isLoading || context.isLoading) && <CircularProgress aria-label="Loading location authoring" />}
    {(regions.error || context.error) && <Alert severity="error" action={<Button onClick={() => { void regions.refetch(); void context.refetch(); }}>Retry</Button>}>
      {errorMessage(regions.error ?? context.error)}. Select a save first if none is active.</Alert>}
    {regionId === null && <Alert severity="info">Select a region to begin drawing or resume its saved local drafts.</Alert>}
    {context.data && !context.error && <LocationWorkspace key={`${context.data.saveKey}:${regionId}`} context={context.data} onRefresh={() => context.refetch()} />}
  </Box>;
}
