import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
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
import {
  applyTitles,
  exportTitleDraft,
  fetchTitleScope,
  fetchSavedTitleDraft,
  saveUnfinishedTitleDraft,
  importTitleFile,
  readLocalTitleDraft,
  reviewTitles,
  scopeKey,
  scopeLabel,
  titleError,
  titleLabels,
  type ReignDraft,
  type ScopeDraft,
  type TitleDraft,
  type TitleKind,
  type TitleOverview,
  type TitleReview,
} from './titleHistoryData';
import ReignEditor from './ReignEditor';

interface Props {
  context: TitleOverview;
  onRefresh: () => Promise<TitleOverview>;
}

export default function ReignsWorkspace({ context, onRefresh }: Props): React.JSX.Element {
  const storageKey = `title-history:${context.saveKey}:v1`;
  const [initial] = useState(() => {
    const empty: TitleDraft = {
      version: 1,
      saveKey: context.saveKey,
      snapshot: context.snapshot,
      scopes: [],
    };
    if (typeof window === 'undefined') return { draft: empty, error: '' };
    try {
      const text = localStorage.getItem(storageKey);
      const draft = text ? readLocalTitleDraft(JSON.parse(text)) : empty;
      if (!draft || draft.saveKey !== context.saveKey)
        throw new Error('Stored draft is invalid or belongs to a different save');
      return { draft, error: '' };
    } catch (error) {
      return {
        draft: empty,
        error: `${titleError(error)}. Local cache was not overwritten; export your work before resetting it.`,
      };
    }
  });
  const [draft, setDraft] = useState(initial.draft);
  const [storageError, setStorageError] = useState(initial.error);
  const [included, setIncluded] = useState(initial.draft.scopes.map((_, index) => index));
  const [selected, setSelected] = useState(0);
  const [kind, setKind] = useState<TitleKind>('champion');
  const [regionId, setRegionId] = useState(context.regions[0]?.id ?? 0);
  const [page, setPage] = useState(0);
  const [rowSearch, setRowSearch] = useState('');
  const [editing, setEditing] = useState<ReignDraft | null>(null);
  const [review, setReview] = useState<TitleReview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [loadedRevision, setLoadedRevision] = useState<number | null>(null);
  const [finalizingKeys, setFinalizingKeys] = useState<string[]>([]);
  const [reviewedKeys, setReviewedKeys] = useState<string[] | null>(null);
  const [reviewedScope, setReviewedScope] = useState<string | null>(null);
  const [unparsed, setUnparsed] = useState<Array<{ line: number; text: string }>>([]);
  const errorSummary = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const savedDraft = useQuery({
    queryKey: ['title-history-draft', context.saveKey],
    queryFn: fetchSavedTitleDraft,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const reviewMutation = useMutation({ mutationFn: reviewTitles, onSuccess: setReview });
  const applyMutation = useMutation({
    mutationFn: applyTitles,
    onSuccess: async (result) => {
      const appliedIndices = new Set(included);
      setDraft((previous) => ({
        ...previous,
        snapshot: result.snapshot,
        saveKey: result.saveKey,
        scopes: reviewedKeys
          ? previous.scopes.map((entry) =>
              scopeKey(entry) === reviewedScope
                ? {
                    ...entry,
                    reigns: entry.reigns.map((reign) =>
                      reviewedKeys.includes(reign.key)
                        ? {
                            ...reign,
                            id: result.reignIds[`${scopeKey(entry)}:${reign.key}`] ?? reign.id,
                          }
                        : reign,
                    ),
                  }
                : entry,
            )
          : previous.scopes.filter((_, index) => !appliedIndices.has(index)),
      }));
      setFinalizingKeys([]);
      setReviewedKeys(null);
      setReviewedScope(null);
      setIncluded([]);
      setSelected(0);
      setReview(null);
      setConfirmed(false);
      setMessage(
        `Saved ${result.saved} reigns across ${result.adopted} authoritative scopes. Other local scope drafts are retained.`,
      );
      await Promise.all(
        [
          'title-history',
          'leagueData',
          'trainers',
          'trainer',
          'trainer-directory',
          'trainer-management',
          'trainer-rating-leaderboard',
          'regions',
          'region',
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  const busy = working || reviewMutation.isPending || applyMutation.isPending;
  const stale = draft.snapshot !== context.snapshot;
  const scope = draft.scopes[selected];
  useEffect(() => {
    if (storageError) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
    } catch (error) {
      setStorageError(`Local autosave failed: ${titleError(error)}. Export JSON before leaving.`);
    }
  }, [draft, storageError, storageKey]);
  useEffect(() => {
    if (!draft.scopes.length && !busy) return;
    const unload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const navigate = (event: MouseEvent): void => {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.target === '_blank' ||
        anchor.origin !== window.location.origin ||
        anchor.pathname === window.location.pathname
      )
        return;
      if (
        busy ||
        !window.confirm(
          'Leave title history? Local scope drafts are retained in this browser; export JSON if local autosave failed.',
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', navigate, true);
    };
  }, [draft.scopes.length, busy]);
  useEffect(() => {
    if (review?.issues.length) errorSummary.current?.focus();
  }, [review]);

  function change(next: TitleDraft): void {
    setDraft(next);
    setReview(null);
    setConfirmed(false);
    setMessage('');
    setFailure('');
    reviewMutation.reset();
    applyMutation.reset();
  }
  function updateScope(next: ScopeDraft): void {
    change({
      ...draft,
      scopes: draft.scopes.map((entry, index) => (index === selected ? next : entry)),
    });
  }
  async function perform(work: () => Promise<void>): Promise<void> {
    setWorking(true);
    setFailure('');
    try {
      await work();
    } catch (error) {
      setFailure(titleError(error));
    } finally {
      setWorking(false);
    }
  }
  const rows =
    scope?.reigns.filter((reign) =>
      `${reign.trainer_name} ${reign.source_ref ?? ''} ${reign.starts_on}`
        .toLowerCase()
        .includes(rowSearch.toLowerCase()),
    ) ?? [];
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(rows.length / 25) - 1));
  const trainerName = (id: number): string =>
    context.scopes.flatMap((entry) => entry.current).find((trainer) => trainer.id === id)?.name ??
    draft.scopes.flatMap((entry) => entry.reigns).find((reign) => reign.trainer_id === id)
      ?.trainer_name ??
    `#${id}`;
  return (
    <Stack spacing={2}>
      <Typography>
        Save date: {context.gameDate} · Four equal E4 memberships · End dates are exclusive
      </Typography>
      {!context.schemaReady && (
        <Alert severity="info">
          This save has not received the title-history schema upgrade. Unfinished history can be
          saved; canonical finalization stays unavailable. No automatic migration is performed.
        </Alert>
      )}
      {storageError && (
        <Alert
          severity="warning"
          action={
            <Button
              onClick={() => {
                if (
                  window.confirm(
                    'Allow the current local draft to replace the stored cache? Export anything you need first.',
                  )
                )
                  setStorageError('');
              }}
            >
              Enable local autosave
            </Button>
          }
        >
          {storageError}
        </Alert>
      )}
      {(failure || reviewMutation.error || applyMutation.error) && (
        <Alert severity="error">
          {failure || titleError(reviewMutation.error ?? applyMutation.error)}
        </Alert>
      )}
      {message && <Alert severity="success">{message}</Alert>}
      <Paper sx={{ p: 2 }}>
        <Stack spacing={1}>
          <Typography variant="h6" component="h2">
            Unfinished history — save years now, finalize dates later
          </Typography>
          <Typography variant="body2">
            Save all scope drafts, including held people/regions, without changing current titles.
            Tour lookup uses this saved version as provisional evidence. Finalization below is a
            separate operation.
          </Typography>
          {savedDraft.isPending && (
            <Typography role="status">Checking saved unfinished history…</Typography>
          )}
          {savedDraft.error && (
            <Alert severity="error">
              {titleError(savedDraft.error)}{' '}
              <Button onClick={() => void savedDraft.refetch()}>Retry loading saved history</Button>
            </Alert>
          )}
          {savedDraft.data && (
            <Typography variant="body2">
              Saved version {savedDraft.data.revision} ·{' '}
              {savedDraft.data.history.draft.scopes.reduce(
                (total, entry) => total + entry.reigns.length,
                0,
              )}{' '}
              reigns. Loading it will not happen automatically.
            </Typography>
          )}
          <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button
              variant="contained"
              disabled={busy || savedDraft.isPending || !!savedDraft.error || !draft.scopes.length}
              onClick={() =>
                void perform(async () => {
                  const revision = loadedRevision ?? savedDraft.data?.revision ?? 0;
                  if (
                    loadedRevision === null &&
                    savedDraft.data &&
                    !window.confirm(
                      'Replace the saved unfinished history with ALL current browser scope drafts? Load or export the saved version first if you need to keep it. Current titles will not change.',
                    )
                  )
                    return;
                  const saved = await saveUnfinishedTitleDraft(
                    { draft, unparsed, notices: [] },
                    revision,
                  );
                  setDraft(saved.history.draft);
                  setLoadedRevision(saved.revision);
                  queryClient.setQueryData(['title-history-draft', context.saveKey], saved);
                  setMessage(
                    `Unfinished history saved (version ${saved.revision}). Years and held records retained; current titles unchanged. Tour lookup can use this version.`,
                  );
                })
              }
            >
              Save unfinished history
            </Button>
            <Button
              disabled={busy || !savedDraft.data}
              onClick={() => {
                const saved = savedDraft.data;
                if (
                  !saved ||
                  (draft.scopes.length &&
                    !window.confirm(
                      'Replace the browser draft with saved unfinished history? Export local edits first.',
                    ))
                )
                  return;
                change(saved.history.draft);
                setUnparsed(saved.history.unparsed);
                setLoadedRevision(saved.revision);
                setIncluded(saved.history.draft.scopes.map((_, index) => index));
                setSelected(0);
                setPage(0);
                setMessage(saved.history.notices.join(' '));
              }}
            >
              Load saved unfinished history
            </Button>
            <Button disabled={busy} onClick={() => void savedDraft.refetch()}>
              Refresh saved version
            </Button>
          </Stack>
        </Stack>
      </Paper>
      {stale && (
        <Alert
          severity="warning"
          action={
            <Button
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'Use the refreshed save context for these drafts? Inspect current holders below first. Review will show all removals and replacements before saving.',
                  )
                ) {
                  change({ ...draft, snapshot: context.snapshot });
                }
              }}
            >
              Use refreshed context
            </Button>
          }
        >
          The saved context differs from this draft. Inspect the current holders/timelines, then
          explicitly accept refreshed context and review again. Draft values have not been replaced.
        </Alert>
      )}
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button component="label" disabled={busy}>
          Import history text / draft JSON
          <input
            type="file"
            hidden
            accept=".txt,.json,text/plain,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (
                draft.scopes.length &&
                !window.confirm(
                  'Replace local scope drafts with this import? Export first to keep them. Saved history is not changed by import.',
                )
              )
                return;
              void perform(async () => {
                const imported = await importTitleFile(file);
                change(imported.draft);
                setIncluded(imported.draft.scopes.map((_, index) => index));
                setSelected(0);
                setPage(0);
                setRowSearch('');
                setUnparsed(imported.unparsed);
                setMessage(imported.notices.join(' '));
              });
            }}
          />
        </Button>
        <Button disabled={busy} onClick={() => exportTitleDraft(draft, unparsed)}>
          Export draft JSON
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await onRefresh();
              setReview(null);
              setConfirmed(false);
            })
          }
        >
          Refresh saved context
        </Button>
      </Stack>
      {unparsed.length > 0 && (
        <Paper sx={{ p: 2 }}>
          <details>
            <summary>{unparsed.length} unparsed source lines retained for inspection</summary>
            <Box
              component="pre"
              sx={{
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                maxHeight: 240,
                overflow: 'auto',
              }}
            >
              {unparsed.map((line) => `${line.line}: ${line.text}`).join('\n')}
            </Box>
          </details>
        </Paper>
      )}
      <Paper sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">
            Open a saved timeline
          </Typography>
          <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
            <TextField
              select
              label="Title"
              value={kind}
              disabled={busy}
              sx={{ minWidth: 180 }}
              onChange={(event) => setKind(event.target.value as TitleKind)}
            >
              {Object.entries(titleLabels).map(([value, label]) => (
                <MenuItem key={value} value={value}>
                  {label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Region"
              value={regionId}
              disabled={busy || kind === 'grand_champion'}
              sx={{ minWidth: 180 }}
              onChange={(event) => setRegionId(Number(event.target.value))}
            >
              {context.regions.map((region) => (
                <MenuItem key={region.id} value={region.id}>
                  {region.name}
                </MenuItem>
              ))}
            </TextField>
            <Button
              disabled={busy || stale}
              onClick={() =>
                void perform(async () => {
                  const key = { kind, region_id: kind === 'grand_champion' ? null : regionId };
                  const loaded = await fetchTitleScope(key);
                  if (loaded.saveKey !== draft.saveKey || loaded.snapshot !== draft.snapshot)
                    throw new Error('Save context changed. Refresh and inspect it before loading.');
                  const index = draft.scopes.findIndex(
                    (entry) => scopeKey(entry) === scopeKey(key),
                  );
                  if (index >= 0) {
                    setSelected(index);
                    return;
                  }
                  change({ ...draft, scopes: [...draft.scopes, loaded.scope] });
                  setIncluded([...included, draft.scopes.length]);
                  setSelected(draft.scopes.length);
                  setPage(0);
                })
              }
            >
              Load timeline
            </Button>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Current holders:{' '}
            {context.scopes
              .find(
                (entry) =>
                  entry.kind === kind &&
                  entry.region_id === (kind === 'grand_champion' ? null : regionId),
              )
              ?.current.map((trainer) => `${trainer.name} (#${trainer.id})`)
              .join(', ') || 'Vacant'}
            .
          </Typography>
        </Stack>
      </Paper>
      {draft.scopes.length === 0 ? (
        <Alert severity="info">
          Import your source file or load a timeline above. Nothing has been imported automatically.
        </Alert>
      ) : (
        <>
          <Paper sx={{ p: 2 }}>
            <Typography variant="h6" component="h2">
              Scope drafts to review
            </Typography>
            <Stack gap={1} sx={{ mt: 1 }}>
              {draft.scopes.map((entry, index) => (
                <Stack
                  key={`${index}:${entry.region_name}`}
                  direction="row"
                  gap={1}
                  alignItems="center"
                  flexWrap="wrap"
                >
                  <Checkbox
                    checked={included.includes(index)}
                    disabled={busy}
                    inputProps={{ 'aria-label': `Include ${scopeLabel(entry)} in review` }}
                    onChange={(_, checked) => {
                      setIncluded(
                        checked
                          ? [...included, index]
                          : included.filter((value) => value !== index),
                      );
                      setReview(null);
                      setConfirmed(false);
                    }}
                  />
                  <Button
                    disabled={busy}
                    variant={selected === index ? 'outlined' : 'text'}
                    onClick={() => {
                      setSelected(index);
                      setPage(0);
                      setRowSearch('');
                      setFinalizingKeys([]);
                    }}
                  >
                    {scopeLabel(entry)} ({entry.reigns.length})
                  </Button>
                  <Chip
                    size="small"
                    label={
                      entry.adopt
                        ? 'Authoritative on save'
                        : 'History only — current holders preserved'
                    }
                  />
                </Stack>
              ))}
            </Stack>
          </Paper>
          {scope && (
            <Paper sx={{ p: 2 }}>
              <Stack spacing={2}>
                <Typography variant="h6" component="h2" id="scope-editor" tabIndex={-1}>
                  {scopeLabel(scope)}
                </Typography>
                {scope.kind !== 'grand_champion' && (
                  <TextField
                    select
                    label="Region mapping"
                    value={scope.region_id ?? ''}
                    disabled={busy}
                    onChange={(event) => {
                      const region = context.regions.find(
                        (entry) => entry.id === Number(event.target.value),
                      );
                      if (region)
                        updateScope({ ...scope, region_id: region.id, region_name: region.name });
                    }}
                  >
                    <MenuItem value="">Unresolved — choose a supported region</MenuItem>
                    {context.regions.map((region) => (
                      <MenuItem key={region.id} value={region.id}>
                        {region.name}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={scope.adopt}
                      disabled={
                        busy ||
                        context.scopes.some(
                          (entry) => scopeKey(entry) === scopeKey(scope) && entry.adopted,
                        )
                      }
                      onChange={(_, checked) => updateScope({ ...scope, adopt: checked })}
                    />
                  }
                  label="Use this timeline as the authoritative history and reconcile current holders"
                />
                <Typography variant="body2" color="text.secondary">
                  Leave unchecked to store history without replacing legacy current titles. An
                  already adopted scope stays authoritative. An adopted empty timeline means a
                  deliberate vacancy.
                </Typography>
                <Stack direction="row" gap={1} flexWrap="wrap">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      setEditing({
                        key: crypto.randomUUID(),
                        id: null,
                        trainer_id: null,
                        trainer_name: '',
                        starts_on: '',
                        ends_on: null,
                        source_ref: null,
                        notes: null,
                      })
                    }
                  >
                    Add reign
                  </Button>
                  <Button
                    color="warning"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          'Remove this scope from local drafts only? Saved history will not be changed.',
                        )
                      )
                        return;
                      const scopes = draft.scopes.filter((_, index) => index !== selected);
                      change({ ...draft, scopes });
                      setIncluded(
                        included
                          .filter((index) => index !== selected)
                          .map((index) => (index > selected ? index - 1 : index)),
                      );
                      setSelected(0);
                    }}
                  >
                    Remove scope draft
                  </Button>
                  <TextField
                    size="small"
                    label="Find a draft reign"
                    value={rowSearch}
                    onChange={(event) => {
                      setRowSearch(event.target.value);
                      setPage(0);
                    }}
                  />
                </Stack>
                <TableContainer>
                  <Table size="small" aria-label="Draft title reigns">
                    <TableHead>
                      <TableRow>
                        <TableCell>Finalize row</TableCell>
                        <TableCell>Trainer</TableCell>
                        <TableCell>Start</TableCell>
                        <TableCell>End (excluded when exact)</TableCell>
                        <TableCell>Source</TableCell>
                        <TableCell>Actions</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rows.slice(visiblePage * 25, visiblePage * 25 + 25).map((reign) => (
                        <TableRow key={reign.key}>
                          <TableCell>
                            <Checkbox
                              disabled={busy}
                              checked={finalizingKeys.includes(reign.key)}
                              inputProps={{
                                'aria-label': `Finalize ${reign.trainer_name || 'unresolved reign'}`,
                              }}
                              onChange={(_, checked) =>
                                setFinalizingKeys((previous) =>
                                  checked
                                    ? [...previous, reign.key]
                                    : previous.filter((key) => key !== reign.key),
                                )
                              }
                            />
                          </TableCell>
                          <TableCell>
                            {reign.trainer_name || 'Unresolved trainer'}{' '}
                            {reign.trainer_id !== null ? `(#${reign.trainer_id})` : '— held'}
                          </TableCell>
                          <TableCell>
                            {reign.starts_on ||
                              (reign.starts_year
                                ? `${reign.starts_year} (year only)`
                                : 'Unknown / source year')}
                          </TableCell>
                          <TableCell>
                            {reign.ends_on === null
                              ? 'Ongoing'
                              : reign.ends_on ||
                                (reign.ends_year
                                  ? `${reign.ends_year} (year only)`
                                  : 'Unknown / source year')}
                          </TableCell>
                          <TableCell sx={{ maxWidth: 280, overflowWrap: 'anywhere' }}>
                            {reign.source_ref ?? 'Manual entry'}
                          </TableCell>
                          <TableCell>
                            <Button disabled={busy} onClick={() => setEditing(reign)}>
                              Edit
                            </Button>
                            <Button
                              color="warning"
                              disabled={busy}
                              onClick={() => {
                                if (
                                  reign.id !== null &&
                                  !window.confirm(
                                    'Remove this saved reign from the proposed timeline? The deletion will appear in review; nothing is deleted yet.',
                                  )
                                )
                                  return;
                                updateScope({
                                  ...scope,
                                  reigns: scope.reigns.filter((entry) => entry.key !== reign.key),
                                });
                              }}
                            >
                              Remove
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {!rows.length && (
                        <TableRow>
                          <TableCell colSpan={6}>
                            No matching draft reigns. Add a reign, or keep an empty timeline to
                            represent a vacancy.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component="div"
                  count={rows.length}
                  page={visiblePage}
                  rowsPerPage={25}
                  rowsPerPageOptions={[25]}
                  onPageChange={(_, next) => setPage(next)}
                />
                <Typography variant="body2">
                  To finalize just a transition, give the affected rows exact dates, select them
                  above, then review them merged with the existing canonical timeline. This does not
                  adopt an incomplete scope or require dates for unrelated source rows.
                </Typography>
                <Button
                  disabled={
                    busy ||
                    stale ||
                    !finalizingKeys.length ||
                    (scope.kind !== 'grand_champion' && scope.region_id === null)
                  }
                  onClick={() =>
                    void perform(async () => {
                      const canonical = await fetchTitleScope(scope);
                      if (
                        canonical.snapshot !== draft.snapshot ||
                        canonical.saveKey !== draft.saveKey
                      )
                        throw new Error('Save context changed; refresh it first.');
                      const merged = [...canonical.scope.reigns];
                      for (const row of scope.reigns.filter((entry) =>
                        finalizingKeys.includes(entry.key),
                      )) {
                        const index = merged.findIndex(
                          (entry) =>
                            (row.id !== null && entry.id === row.id) ||
                            (row.source_ref !== null && entry.source_ref === row.source_ref),
                        );
                        if (index < 0) merged.push(row);
                        else merged[index] = { ...row, id: merged[index].id };
                      }
                      setReviewedKeys([...finalizingKeys]);
                      setReviewedScope(scopeKey(scope));
                      setReview(null);
                      setConfirmed(false);
                      reviewMutation.mutate({
                        ...draft,
                        scopes: [{ ...canonical.scope, reigns: merged }],
                      });
                    })
                  }
                >
                  Review {finalizingKeys.length} selected row(s) only
                </Button>
              </Stack>
            </Paper>
          )}
          <Button
            variant="contained"
            disabled={busy || included.length === 0 || stale}
            onClick={() => {
              setReviewedKeys(null);
              setReview(null);
              setConfirmed(false);
              reviewMutation.mutate({
                ...draft,
                scopes: draft.scopes.filter((_, index) => included.includes(index)),
              });
            }}
          >
            {reviewMutation.isPending
              ? 'Reviewing…'
              : `Review ${included.length} complete scope(s) for finalization / adoption`}
          </Button>
        </>
      )}
      {review && (
        <Paper sx={{ p: 2 }}>
          <Stack spacing={2}>
            <Typography variant="h6" component="h2">
              Review — nothing saved yet
            </Typography>
            {review.issues.length > 0 && (
              <Box
                ref={errorSummary}
                tabIndex={-1}
                role="alert"
                aria-label="Title history validation errors"
              >
                <Typography color="error">
                  Resolve {review.issues.length} issue(s) before finalizing. Saving unfinished
                  history above remains available.
                </Typography>
                <details>
                  <summary>Inspect finalization issues ({review.issues.length})</summary>
                  {review.issues.map((issue, index) => (
                    <Box key={index}>
                      <Button
                        color="error"
                        sx={{
                          textAlign: 'left',
                          justifyContent: 'flex-start',
                          textTransform: 'none',
                        }}
                        onClick={() => {
                          const scopeIndex = draft.scopes.findIndex(
                            (entry) => scopeKey(entry) === issue.scope,
                          );
                          if (scopeIndex < 0) return;
                          setSelected(scopeIndex);
                          const row = draft.scopes[scopeIndex].reigns.find(
                            (entry) => entry.key === issue.key,
                          );
                          if (row) setEditing(row);
                          else
                            requestAnimationFrame(() =>
                              document.getElementById('scope-editor')?.focus(),
                            );
                        }}
                      >
                        {issue.scope}: {issue.message}
                      </Button>
                    </Box>
                  ))}
                </details>
              </Box>
            )}
            {review.notices.map((notice) => (
              <Typography key={notice} variant="body2" color="text.secondary">
                {notice}
              </Typography>
            ))}
            {review.changes.map((change) => (
              <Typography key={change.scope}>
                {change.scope}: +{change.added} new · {change.edited} edited · {change.removed}{' '}
                removed{change.adopting ? ' · ADOPTING HISTORY' : ''}
              </Typography>
            ))}
            {review.projections.map((projection) => (
              <Alert key={scopeKey(projection)} severity={projection.changed ? 'warning' : 'info'}>
                {scopeKey(projection)} current holders:{' '}
                {projection.before.map((id) => `${trainerName(id)} (#${id})`).join(', ') ||
                  'Vacant'}{' '}
                →{' '}
                {projection.after.map((id) => `${trainerName(id)} (#${id})`).join(', ') || 'Vacant'}
              </Alert>
            ))}
            <details>
              <summary>Exact before/after timeline edits ({review.edits.length})</summary>
              <Box
                component="pre"
                sx={{
                  maxHeight: 420,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {JSON.stringify(review.edits, null, 2)}
              </Box>
            </details>
            <FormControlLabel
              control={
                <Checkbox
                  checked={confirmed}
                  disabled={busy || !review.canApply}
                  onChange={(_, checked) => setConfirmed(checked)}
                />
              }
              label="I approve these exact timeline edits, removals and current-holder changes."
            />
            <Button
              variant="contained"
              disabled={busy || !confirmed || !review.canApply}
              onClick={() => applyMutation.mutate(review)}
            >
              {applyMutation.isPending ? 'Saving…' : 'Save exact reviewed changes'}
            </Button>
          </Stack>
        </Paper>
      )}
      {editing && scope && (
        <ReignEditor
          key={editing.key}
          reign={editing}
          issues={
            review?.issues.filter(
              (issue) => issue.scope === scopeKey(scope) && issue.key === editing.key,
            ) ?? []
          }
          onClose={() => setEditing(null)}
          onSave={(reign) => {
            const exists = scope.reigns.some((entry) => entry.key === reign.key);
            updateScope({
              ...scope,
              reigns: exists
                ? scope.reigns.map((entry) => (entry.key === reign.key ? reign : entry))
                : [...scope.reigns, reign],
            });
            setEditing(null);
          }}
        />
      )}
    </Stack>
  );
}
