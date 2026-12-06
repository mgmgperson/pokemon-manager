import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  List, ListItemButton, ListItemText, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { errorMessage, formatPopulation } from '../../cities/management/cityManagementData';
import { applyLocationDrafts, blankLocationBundle, exportLocationBundle, locationDraftStorageKey, parseLocationBundle,
  previewLocationDrafts, type AuthoringContext, type AuthoringPreview, type EditableLocationDraft, type LocationDraftBundle } from './locationAuthoringData';
import LocationPolygonEditor from './LocationPolygonEditor';

interface Props { context: AuthoringContext; onRefresh: () => Promise<unknown>; }
function restore(context: AuthoringContext): { bundle: LocationDraftBundle; error: string | null } {
  try {
    const stored = localStorage.getItem(locationDraftStorageKey(context));
    return { bundle: stored ? parseLocationBundle(JSON.parse(stored), context) : blankLocationBundle(context), error: null };
  } catch (error) { return { bundle: blankLocationBundle(context), error: `Local draft could not be restored: ${errorMessage(error)}. Import an exported JSON to recover it.` }; }
}

export default function LocationWorkspace({ context, onRefresh }: Props): React.JSX.Element {
  const queryClient = useQueryClient(), [initial] = useState(() => restore(context));
  const [bundle, setBundle] = useState(initial.bundle), [storageError, setStorageError] = useState(initial.error);
  const [selectedKey, setSelectedKey] = useState<string | null>(initial.bundle.drafts[0]?.key ?? null);
  const [drawing, setDrawing] = useState(false), [preview, setPreview] = useState<AuthoringPreview | null>(null);
  const [confirm, setConfirm] = useState(false), [notice, setNotice] = useState<string | null>(null), [importError, setImportError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const selected = bundle.drafts.find(draft => draft.key === selectedKey), mapChanged = bundle.mapVersion !== context.mapVersion;
  const previewMutation = useMutation({ mutationFn: () => previewLocationDrafts(context, bundle),
    onSuccess: value => { setPreview(value); setNotice(null); } });
  const applyMutation = useMutation({ mutationFn: () => applyLocationDrafts(preview!), onSuccess: async created => {
    setBundle(blankLocationBundle(context)); setPreview(null); setSelectedKey(null); setConfirm(false); setDrawing(false);
    setSuccess(`Created ${created.length} locations. Existing cities and locations were preserved; city floors did not create links.`);
    await queryClient.invalidateQueries();
  } });
  const busy = previewMutation.isPending || applyMutation.isPending;
  useEffect(() => {
    if (storageError || mapChanged) return;
    try { localStorage.setItem(locationDraftStorageKey(context), JSON.stringify(bundle)); }
    catch (error) { setStorageError(`Local autosave failed: ${errorMessage(error)}. Export JSON before leaving.`); }
  }, [bundle, context, mapChanged, storageError]);
  function change(next: LocationDraftBundle): void {
    setBundle(next); setPreview(null); setConfirm(false); setNotice(null); setSuccess(null); previewMutation.reset(); applyMutation.reset();
  }
  function editSelected(patch: Partial<EditableLocationDraft>): void {
    change({ ...bundle, drafts: bundle.drafts.map(draft => draft.key === selectedKey ? { ...draft, ...patch } : draft) });
  }
  const validPreview = preview && preview.request.snapshot === context.snapshot ? preview : null;
  return <Stack spacing={2}>
    <Paper sx={{ p: 2 }}>
      <Typography>{context.region.name}: {formatPopulation(context.region.population)} people · Saved locations: {context.locations.length} / {formatPopulation(context.assignedPopulation)} people · Unallocated: {formatPopulation(context.remainingPopulation)}</Typography>
      <Button disabled={busy} onClick={async () => { setPreview(null); setConfirm(false); await onRefresh(); }}>Refresh save context</Button>
      <Typography variant="caption" display="block">Drafts are isolated by save and region. Refresh context after switching saves. Saving locations does not link or move cities.</Typography>
    </Paper>
    {context.remainingPopulation === 0 && <Alert severity="info">The saved locations already use the full regional population. No additional batch can be allocated without an explicit edit in the existing tools.</Alert>}
    {!context.mapVersion && <Alert severity="error">A region map is required before drawing or saving locations.</Alert>}
    {mapChanged && <Alert severity="warning" action={<Button disabled={busy} onClick={() => change({ ...bundle, mapVersion: context.mapVersion })}>Use drafts on current map</Button>}>
      The map changed since these drafts were saved. Review their boundaries before accepting the current map and previewing again.</Alert>}
    {storageError && <Alert severity="warning" action={<Button onClick={() => setStorageError(null)}>Retry autosave</Button>}>{storageError}</Alert>}
    {importError && <Alert severity="error">{importError}</Alert>}
    {(previewMutation.error || applyMutation.error) && <Alert severity="error">{errorMessage(previewMutation.error ?? applyMutation.error)}</Alert>}
    {notice && <Alert severity="warning">{notice}</Alert>}
    {success && <Alert severity="success">{success}</Alert>}
    <Stack direction="row" gap={1} flexWrap="wrap">
      <Button variant="contained" disabled={busy || !context.mapVersion || mapChanged || bundle.drafts.length >= 200} onClick={() => {
        const draft: EditableLocationDraft = { key: crypto.randomUUID(), name: '', weight: '1', polygon: [], description: '', cityIds: [], exactCityPopulation: false };
        change({ ...bundle, drafts: [...bundle.drafts, draft] }); setSelectedKey(draft.key); setDrawing(true);
      }}>Draw new location</Button>
      <Button disabled={busy} onClick={() => exportLocationBundle(bundle)}>Export drafts JSON</Button>
      <Button component="label" disabled={busy}>Import drafts JSON<input type="file" accept="application/json,.json" hidden onChange={async event => {
        const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
        try {
          if (file.size > 2 * 1024 * 1024) throw new Error('Draft JSON must be at most 2 MB.');
          const restored = parseLocationBundle(JSON.parse(await file.text()), context);
          if (bundle.drafts.length && !window.confirm('Replace the current local drafts with this file? Export first if you need to keep them.')) return;
          change(restored); setSelectedKey(restored.drafts[0]?.key ?? null); setDrawing(false); setImportError(null); setStorageError(null);
        } catch (error) { setImportError(errorMessage(error)); }
      }} /></Button>
    </Stack>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(300px, 1fr)' }, gap: 2 }}>
      <Paper sx={{ p: 2, minWidth: 0 }}><LocationPolygonEditor context={context} drafts={bundle.drafts} selectedKey={selectedKey}
        drawing={drawing} disabled={busy || mapChanged} onSelect={key => { setSelectedKey(key); setDrawing(false); }}
        onChange={polygon => editSelected({ polygon })} onFinish={() => setDrawing(false)} /></Paper>
      <Stack spacing={2}>
        <Paper sx={{ p: 2, maxHeight: 220, overflow: 'auto' }}>
          <Typography variant="h6">Draft locations ({bundle.drafts.length})</Typography>
          {!bundle.drafts.length && <Typography color="text.secondary">Draw a polygon to start. No database rows are created yet.</Typography>}
          <List dense>{bundle.drafts.map((draft, index) => <ListItemButton key={draft.key} selected={draft.key === selectedKey} disabled={busy}
            onClick={() => { setSelectedKey(draft.key); setDrawing(draft.polygon.length < 3); }}>
            <ListItemText primary={draft.name || `Unnamed draft ${index + 1}`} secondary={`${draft.polygon.length} vertices · Weight ${draft.weight || 'missing'}`} /></ListItemButton>)}</List>
        </Paper>
        {selected && <Paper component="fieldset" disabled={busy || mapChanged} sx={{ p: 2, m: 0, border: 0 }}>
          <Stack spacing={2}>
            <Typography variant="h6">{drawing ? 'Drawing boundary' : 'Location details'}</Typography>
            <TextField label="Location name" value={selected.name} onChange={event => editSelected({ name: event.target.value })} inputProps={{ maxLength: 200 }} />
            <TextField label="Population weight" type="number" value={selected.weight} disabled={selected.exactCityPopulation}
              onChange={event => editSelected({ weight: event.target.value })} helperText="Relative to other drafts, not a final population or polygon area." />
            <TextField label="Description (optional)" multiline minRows={2} value={selected.description} inputProps={{ maxLength: 4000 }} onChange={event => editSelected({ description: event.target.value })} />
            <Autocomplete multiple options={context.cities.filter(city => city.location_id === null)}
              value={context.cities.filter(city => selected.cityIds.includes(city.id))}
              getOptionLabel={city => `${city.name} · ${formatPopulation(city.population)} · #${city.id}`}
              isOptionEqualToValue={(a, b) => a.id === b.id} onChange={(_, cities) => editSelected({ cityIds: cities.map(city => city.id) })}
              renderInput={params => <TextField {...params} label="City population floors (optional)" helperText="Explicit floors only. Cities are not linked, moved or resized." />} />
            <FormControlLabel control={<Checkbox checked={selected.exactCityPopulation} onChange={event => editSelected({ exactCityPopulation: event.target.checked })} />} label="Exact sum of selected cities (city-only core)" />
            <Stack direction="row" flexWrap="wrap" gap={1}>
              <Button disabled={drawing} onClick={() => { setPreview(null); setDrawing(true); }}>Add boundary points</Button>
              <Button color="error" onClick={() => {
                if (!window.confirm('Remove this unsaved location draft?')) return;
                const drafts = bundle.drafts.filter(draft => draft.key !== selectedKey); change({ ...bundle, drafts }); setSelectedKey(drafts[0]?.key ?? null); setDrawing(false);
              }}>Remove draft</Button>
            </Stack>
          </Stack>
        </Paper>}
      </Stack>
    </Box>
    <Paper component="fieldset" disabled={busy || mapChanged} sx={{ p: 2, m: 0, border: 0 }}>
      <Typography variant="h6" gutterBottom>Allocate this batch</Typography>
      <Stack direction="row" gap={2} flexWrap="wrap" alignItems="start">
        <TextField label="Batch population budget" type="number" value={bundle.populationBudget} onChange={event => change({ ...bundle, populationBudget: event.target.value })}
          helperText="An explicit amount; partial batches can leave a regional remainder." />
        <Button onClick={() => change({ ...bundle, populationBudget: String(context.remainingPopulation) })}>Use remaining regional population</Button>
        <TextField label="Seed" value={bundle.seed} onChange={event => change({ ...bundle, seed: event.target.value })} />
        <TextField label="Variation (±%)" type="number" value={bundle.variation} onChange={event => change({ ...bundle, variation: event.target.value })} helperText="0 = deterministic proportions; same seed/settings reproduce jitter." />
        <Button variant="contained" disabled={!bundle.drafts.length || drawing || !context.mapVersion} onClick={() => {
          if (bundle.variation.trim() === '') { setNotice('Enter a variation percentage, including 0 for no jitter.'); return; }
          previewMutation.mutate();
        }}>{previewMutation.isPending ? 'Previewing…' : 'Preview populations'}</Button>
      </Stack>
    </Paper>
    {validPreview && <Paper sx={{ p: 2, overflow: 'auto' }}>
      <Typography variant="h6">Population preview · nothing saved</Typography>
      <Table size="small"><TableHead><TableRow><TableCell>Location</TableCell><TableCell align="right">Population</TableCell><TableCell align="right">Minimum floor</TableCell></TableRow></TableHead>
        <TableBody>{validPreview.locations.map(location => <TableRow key={location.key}><TableCell>{location.name}</TableCell><TableCell align="right">{formatPopulation(location.population)}</TableCell><TableCell align="right">{formatPopulation(location.minimumPopulation)}</TableCell></TableRow>)}</TableBody></Table>
      <Typography sx={{ my: 1 }}>New locations: {validPreview.locations.length} · Population: {formatPopulation(validPreview.request.populationBudget)} · Regional remainder: {formatPopulation(validPreview.remainingPopulation)}</Typography>
      <Button variant="contained" disabled={busy} onClick={() => setConfirm(true)}>Review and save locations</Button>
    </Paper>}
    <Dialog open={confirm && Boolean(validPreview)} onClose={() => { if (!applyMutation.isPending) setConfirm(false); }}>
      <DialogTitle>Create {validPreview?.locations.length} new locations?</DialogTitle>
      <DialogContent>
        {applyMutation.error && <Alert severity="error" sx={{ mb: 2 }}>{errorMessage(applyMutation.error)}</Alert>}
        This creates the exact previewed names, polygons, descriptions and populations in the selected save. Existing rows are preserved. City floors do not create city links. The whole batch rolls back if any insert fails.
      </DialogContent>
      <DialogActions><Button disabled={applyMutation.isPending} onClick={() => setConfirm(false)}>Cancel</Button>
        <Button variant="contained" disabled={applyMutation.isPending} onClick={() => applyMutation.mutate()}>{applyMutation.isPending ? 'Saving…' : 'Confirm and create locations'}</Button></DialogActions>
    </Dialog>
  </Stack>;
}
