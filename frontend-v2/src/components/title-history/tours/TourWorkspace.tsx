import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  fetchTitleTrainerOptions,
  importTitleFile,
  scopeKey,
  titleError,
  type ReignDraft,
  type ScopeKey,
} from '../titleHistoryData';
import {
  applyTour,
  exportTour,
  generateTour,
  importTour,
  initialTourBrief,
  reviewTour,
  type ReignLink,
  type TourContext,
  type TourDraft,
  type TourReview,
} from './tourData';
import TourBriefForm from './TourBriefForm';
import TourRecordEditor, { TourCalendar } from './TourRecordEditor';
import TourRouteEditor from './TourRouteEditor';
import TourMatchups from './TourMatchups';
import TourBattleReroll from './TourBattleReroll';
import TourHistoryRows from './TourHistoryRows';
import ReignEditor from '../ReignEditor';
import TourTitleChange from './TourTitleChange';

interface Props {
  context: TourContext;
  onRefresh: () => Promise<TourContext>;
  onDirty: (dirty: boolean) => void;
  onOpen: (id: number) => void;
}

export default function TourWorkspace({
  context,
  onRefresh,
  onDirty,
  onOpen,
}: Props): React.JSX.Element {
  const storageKey = `tour-proposal:${context.saveKey}:${context.targetId ?? 'new'}:v1`;
  const targetId = context.targetId,
    saveKey = context.saveKey;
  const [brief, setBrief] = useState(() => initialTourBrief(context));
  const [names, setNames] = useState(context.trainerNames);
  const [draft, setDraft] = useState<TourDraft | null>(context.draft);
  const [editorRevision, setEditorRevision] = useState(0);
  const [editingReign, setEditingReign] = useState<{ scope: ScopeKey; reign: ReignDraft } | null>(
    null,
  );
  const [raw, setRaw] = useState(context.draft ? JSON.stringify(context.draft, null, 2) : '');
  const [review, setReview] = useState<TourReview | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const [newVenuesConfirmed, setNewVenuesConfirmed] = useState(false);
  const [restoring, setRestoring] = useState(true),
    [working, setWorking] = useState(false),
    [inputDirty, setInputDirty] = useState(false);
  const [cacheError, setCacheError] = useState(''),
    [failure, setFailure] = useState(''),
    [notice, setNotice] = useState('');
  const [savedId, setSavedId] = useState<number | null>(null);
  const a = draft?.record.tour.trainer_a_id,
    b = draft?.record.tour.trainer_b_id;
  const identities = useQuery({
    queryKey: ['trainer-options', 'tour-record', a, b],
    enabled: a !== undefined && b !== undefined,
    queryFn: async () => {
      const pairs = await Promise.all(
        [a!, b!].map(
          async (id) =>
            [
              id,
              (await fetchTitleTrainerOptions('', id)).find((trainer) => trainer.id === id)?.name,
            ] as const,
        ),
      );
      return Object.fromEntries(
        pairs.filter((pair): pair is readonly [number, string] => typeof pair[1] === 'string'),
      );
    },
    retry: false,
  });
  const displayNames = { ...names, ...identities.data };
  const errors = useRef<HTMLDivElement>(null),
    client = useQueryClient();
  const generation = useMutation({
    mutationFn: () => generateTour(context, brief),
    onSuccess: replaceDraft,
  });
  const reviewing = useMutation({ mutationFn: reviewTour, onSuccess: setReview });
  const applying = useMutation({
    mutationFn: (review: TourReview) => applyTour(review, newVenuesConfirmed),
    onSuccess: async (result) => {
      setSavedId(result.tourId);
      setDraft(null);
      setRaw('');
      setReview(null);
      setConfirmed(false);
      setInputDirty(false);
      setNotice(`Saved exact reviewed tour #${result.tourId}.`);
      await Promise.all(
        [
          'tours',
          'title-history',
          'title-history-draft',
          'leagueData',
          'trainer',
          'trainer-directory',
          'regions',
          'region',
          'cities',
          'city',
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  const busy =
    restoring || working || generation.isPending || reviewing.isPending || applying.isPending;
  const rawDirty = raw !== (draft ? JSON.stringify(draft, null, 2) : '');
  const stale = !!draft && draft.snapshot !== context.snapshot;
  const dirty =
    inputDirty || rawDirty || (!!draft && JSON.stringify(draft) !== JSON.stringify(context.draft));
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) {
          const restored = await importTour(JSON.parse(stored) as unknown);
          if (restored.saveKey !== saveKey || restored.record.tour.id !== targetId)
            throw new Error('Stored proposal target does not match this editor');
          if (!cancelled) {
            setDraft(restored);
            setRaw(JSON.stringify(restored, null, 2));
          }
        }
      } catch (error) {
        if (!cancelled)
          setCacheError(
            `Local recovery failed: ${titleError(error)}. The stored cache was not overwritten.`,
          );
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storageKey, targetId, saveKey]);
  useEffect(() => {
    if (restoring || cacheError) return;
    try {
      if (draft) localStorage.setItem(storageKey, JSON.stringify(draft));
      else localStorage.removeItem(storageKey);
    } catch (error) {
      setCacheError(`Local autosave failed: ${titleError(error)}. Export JSON before leaving.`);
    }
  }, [draft, restoring, cacheError, storageKey]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const unload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, [dirty, busy]);
  useEffect(() => {
    if (review?.issues.length) errors.current?.focus();
  }, [review]);
  useEffect(() => {
    if (!dirty) return;
    const leaving = (event: MouseEvent): void => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (
        !link ||
        link.target === '_blank' ||
        link.hasAttribute('download') ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        link.origin !== window.location.origin ||
        link.pathname === window.location.pathname
      )
        return;
      if (
        !window.confirm(
          'Leave the tour editor? Generated drafts are retained locally; export JSON to keep a portable copy. Unsent inputs are not saved.',
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener('click', leaving, true);
    return () => document.removeEventListener('click', leaving, true);
  }, [dirty]);
  function change(value: TourDraft | null): void {
    setDraft(value);
    setRaw(value ? JSON.stringify(value, null, 2) : '');
    setReview(null);
    setConfirmed(false);
    setNewVenuesConfirmed(false);
    setFailure('');
    setNotice('');
    setSavedId(null);
    reviewing.reset();
    applying.reset();
  }
  function replaceDraft(value: TourDraft | null): void {
    setEditorRevision((previous) => previous + 1);
    change(value);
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
  const linkKey = (link: ReignLink): string => `${scopeKey(link.scope)}:${link.key}:${link.role}`;
  const apiError = generation.error ?? reviewing.error ?? applying.error;
  return (
    <Stack spacing={2}>
      <Typography>
        Save date: {context.gameDate}. Historical results only; no PWTR, roster or ability changes.
      </Typography>
      {!context.schemaReady && (
        <Alert severity="info">
          Drafts, generation, review and export work on this save. Saving requires the planned
          schema migration; this tool never migrates it.
        </Alert>
      )}
      {(failure || apiError) && (
        <Alert severity="error">
          {failure || titleError(apiError)}. Your inputs/proposal were retained.
        </Alert>
      )}
      {notice && (
        <Alert severity="success">
          {notice}
          {savedId !== null && <Button onClick={() => onOpen(savedId)}>Open saved tour</Button>}
        </Alert>
      )}
      {cacheError && (
        <Alert
          severity="warning"
          action={
            <Button
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'Let the current proposal replace the local cache? Export anything you need first.',
                  )
                )
                  setCacheError('');
              }}
            >
              Enable autosave
            </Button>
          }
        >
          {cacheError}
        </Alert>
      )}
      <Stack direction="row" gap={1} flexWrap="wrap">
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
        <Button component="label" disabled={busy}>
          Import tour JSON
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (
                draft &&
                !window.confirm('Replace this local proposal? Export it first if needed.')
              )
                return;
              void perform(async () => {
                if (file.size > 1500000) throw new Error('Draft must be under 1.5 MB');
                const imported = await importTour(JSON.parse(await file.text()) as unknown);
                if (imported.record.tour.id !== context.targetId)
                  throw new Error(
                    'Open the matching saved tour first, or New tour for a new proposal',
                  );
                replaceDraft(imported);
              });
            }}
          />
        </Button>
        <Button disabled={busy || !draft} onClick={() => draft && exportTour(draft)}>
          Export proposal JSON
        </Button>
        {context.draft && !draft && (
          <Button disabled={busy} onClick={() => replaceDraft(context.draft)}>
            Reload saved record
          </Button>
        )}
      </Stack>
      {stale && (
        <Alert
          severity="warning"
          action={
            <Button
              disabled={busy}
              onClick={() => {
                if (!draft) return;
                if (draft.reigns && draft.reigns.saveKey !== context.saveKey) {
                  setFailure('Attached reign changes belong to another save.');
                  return;
                }
                if (
                  window.confirm(
                    'Use the refreshed save context? Inspect current saved records before re-reviewing all edits.',
                  )
                )
                  change({
                    ...draft,
                    snapshot: context.snapshot,
                    reigns: draft.reigns
                      ? { ...draft.reigns, snapshot: context.titleSnapshot }
                      : null,
                  });
              }}
            >
              Use refreshed context
            </Button>
          }
        >
          Context changed. Local result/date/venue edits were not replaced. Refresh and inspect
          before re-review.
        </Alert>
      )}
      <Paper sx={{ p: 2 }}>
        <details open={!draft}>
          <summary>
            {draft
              ? 'Change inputs and generate again (optional)'
              : '1. Tour details and venue selection'}
          </summary>
          <Stack spacing={2} sx={{ mt: 2 }}>
            <Typography variant="body2">
              Choose the participants, result, month and venue route, then generate once. The
              sections below let you review and save that proposal.
            </Typography>
            <details>
              <summary>Find dated incumbents and possible challengers</summary>
              <Box sx={{ mt: 2 }}>
                <TourMatchups
                  context={context}
                  brief={brief}
                  disabled={busy}
                  onEdited={() => setInputDirty(true)}
                  onPick={(role, candidate) => {
                    setNames((previous) => ({ ...previous, [candidate.id]: candidate.name }));
                    setBrief({
                      ...brief,
                      [role === 'a' ? 'trainer_a_id' : 'trainer_b_id']: candidate.id,
                      winner_id: brief.purpose === 'title' ? null : brief.winner_id,
                      relative_strength: 'even',
                      favored_trainer_id: null,
                      source_ref:
                        brief.source_ref ??
                        `Matchup context (proposal): ${candidate.reasons.join('; ')}`,
                    });
                    setInputDirty(true);
                    setReview(null);
                    setConfirmed(false);
                  }}
                />
              </Box>
            </details>
            <TourBriefForm
              brief={brief}
              context={context}
              names={names}
              disabled={busy}
              onName={(id, name) => setNames((previous) => ({ ...previous, [id]: name }))}
              onChange={(value) => {
                setBrief(value);
                setInputDirty(true);
                setReview(null);
                setConfirmed(false);
              }}
            />
            <TourRouteEditor
              key={`brief:${brief.host_region_id}:${context.snapshot}:${JSON.stringify(brief.route ?? brief.venue_ids)}:${JSON.stringify(brief.new_venues)}`}
              context={context}
              regionId={brief.host_region_id}
              stops={
                brief.route ??
                brief.venue_ids.flatMap((id, index) => {
                  const venue = context.venues.find((venue) => venue.id === id);
                  return venue
                    ? [
                        {
                          ordinal: index + 1,
                          stadium_id: id,
                          scheduled_on: null,
                          venue_name: venue.name,
                          city_name: venue.city_name,
                          capacity: venue.capacity,
                        },
                      ]
                    : [];
                })
              }
              newVenues={brief.new_venues ?? []}
              disabled={busy}
              onBusy={setWorking}
              onEdited={() => setInputDirty(true)}
              onUse={(proposal) => {
                setBrief({
                  ...brief,
                  route: proposal.stops,
                  venue_ids: [],
                  new_venues: proposal.new_venues,
                });
                setInputDirty(true);
                setReview(null);
                setConfirmed(false);
              }}
            />
            <Typography variant="body2" color="text.secondary">
              Strength heuristic before conditioning on the fixed winner: 50/55/65/80%. Seeded
              output is a proposal, not historical ability.
            </Typography>
            <Button
              variant="contained"
              disabled={busy}
              onClick={() => {
                if (
                  draft &&
                  !window.confirm(
                    'Generate a replacement proposal using these inputs/locks? Export current manual edits first.',
                  )
                )
                  return;
                generation.mutate();
              }}
            >
              {generation.isPending ? 'Generating…' : 'Generate result/calendar proposal'}
            </Button>
          </Stack>
        </details>
      </Paper>
      {draft && (
        <>
          <Typography variant="h5" component="h2">
            2. Review your generated tour
          </Typography>
          {draft.record.tour.purpose === 'title' &&
            draft.record.tour.winner_id === draft.record.tour.trainer_a_id &&
            !draft.reigns && (
              <Alert severity="info">
                Successful defense: no title changes. Keep the existing reigns; you can go straight
                to reviewing and saving the tour.
              </Alert>
            )}
          {draft.record.tour.purpose === 'title' &&
            draft.record.tour.winner_id !== draft.record.tour.trainer_a_id && (
              <Alert severity="info">
                The challenger won. Use Title change below to record the transfer while keeping
                unknown dates. Saving results alone does not change title history or league holders.
              </Alert>
            )}
          {rawDirty && (
            <Alert severity="info">
              Use the edited JSON below before making other proposal edits. Your pending JSON has
              not replaced the current draft.
            </Alert>
          )}
          <Paper sx={{ p: 2 }} id="tour-record-editor" tabIndex={-1}>
            <TourRecordEditor
              record={draft.record}
              names={displayNames}
              disabled={busy || rawDirty}
              onChange={(record) =>
                change({
                  ...draft,
                  record,
                  new_venues: draft.new_venues?.filter((venue) =>
                    record.stops.some((stop) => stop.venue_key === venue.key),
                  ),
                })
              }
            >
              <details id="tour-battle-details">
                <summary>
                  Individual battle results ({draft.record.battles.length}) — view, edit or reroll
                </summary>
                <Box sx={{ mt: 2 }}>
                  <TourBattleReroll
                    key={editorRevision}
                    draft={draft}
                    names={displayNames}
                    disabled={busy || stale || rawDirty}
                    onBusy={setWorking}
                    onEdited={() => setInputDirty(true)}
                    onUse={change}
                  />
                </Box>
              </details>
              <details id="tour-venue-details">
                <summary>Edit individual venue stops / dates, map and route</summary>
                <Box sx={{ mt: 2 }}>
                  <TourRouteEditor
                    key={`draft:${editorRevision}:${context.snapshot}:${draft.record.tour.host_region_id}`}
                    context={context}
                    regionId={draft.record.tour.host_region_id}
                    stops={draft.record.stops}
                    newVenues={draft.new_venues ?? []}
                    disabled={busy || stale || rawDirty}
                    onBusy={setWorking}
                    onEdited={() => setInputDirty(true)}
                    onEditStops={(stops) =>
                      change({
                        ...draft,
                        record: { ...draft.record, stops, dates_source: 'authored' },
                        new_venues: draft.new_venues?.filter((venue) =>
                          stops.some((stop) => stop.venue_key === venue.key),
                        ),
                      })
                    }
                    onUse={(proposal) =>
                      void perform(async () => {
                        const candidate = {
                          ...draft,
                          new_venues: proposal.new_venues,
                          record: { ...draft.record, stops: proposal.stops },
                        };
                        const preview = await reviewTour(candidate);
                        change({
                          ...candidate,
                          record: {
                            ...candidate.record,
                            stops: proposal.stops.map((stop) => ({
                              ...stop,
                              scheduled_on:
                                preview.calendar.find((day) => day.stop_ordinal === stop.ordinal)
                                  ?.date ?? null,
                            })),
                          },
                        });
                      })
                    }
                  />
                </Box>
              </details>
            </TourRecordEditor>
          </Paper>
          {draft.record.tour.purpose === 'cup' && (
            <Alert severity="info">
              Cup linkage retained: stage #{draft.record.tour.parent_stage_event_id}, participants #
              {draft.record.tour.participant_a_id} / #{draft.record.tour.participant_b_id}, round{' '}
              {draft.record.tour.round ?? 'unknown'}, group{' '}
              {draft.record.tour.group_label ?? 'none'}. This is a tour fixture, not a battle-match
              wrapper. Edit exact links in advanced JSON; no bracket is generated.
            </Alert>
          )}
          {draft.record.tour.purpose === 'title' &&
            draft.record.tour.winner_id === draft.record.tour.trainer_b_id && (
              <Paper sx={{ p: 2 }} id="tour-title-change" tabIndex={-1}>
                <TourTitleChange
                  context={context}
                  draft={draft}
                  disabled={busy || rawDirty || stale}
                  onUse={change}
                  onBusy={setWorking}
                  onEdit={(scope, reign) => setEditingReign({ scope, reign })}
                />
              </Paper>
            )}
          <Paper sx={{ p: 2 }} id="tour-reign-editor" tabIndex={-1}>
            <details open={!!draft.reigns && draft.reign_mode !== 'unfinished'}>
              <summary>Advanced title-history edits (skip for a defense)</summary>
              <Stack spacing={2} sx={{ mt: 2 }}>
                <Typography variant="body2">
                  For a successful defense, do not select any reigns. These tools are only for
                  explicitly recording title changes or correcting historical records; they are not
                  another generation step.
                </Typography>
                {draft.reigns && (
                  <TextField
                    select
                    label="History storage"
                    value={draft.reign_mode ?? 'finalize'}
                    disabled={busy || rawDirty}
                    onChange={(event) =>
                      change({
                        ...draft,
                        reign_mode: event.target.value as 'finalize' | 'unfinished',
                      })
                    }
                  >
                    <MenuItem value="unfinished">
                      Unfinished tour history — unknown dates allowed
                    </MenuItem>
                    <MenuItem value="finalize">
                      Finalize exact-date reigns — all dates required
                    </MenuItem>
                  </TextField>
                )}
                <TourHistoryRows
                  context={context}
                  draft={draft}
                  disabled={busy || rawDirty || stale}
                  onUse={change}
                  onBusy={setWorking}
                />
                <Button component="label" disabled={busy}>
                  Attach Reigns draft JSON
                  <input
                    type="file"
                    accept=".json,application/json"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file)
                        void perform(async () => {
                          const imported = await importTitleFile(file);
                          change({ ...draft, reigns: imported.draft });
                        });
                    }}
                  />
                </Button>
                {draft.reigns?.scopes.flatMap((scope) =>
                  scope.reigns.map((reign) => (
                    <Stack
                      key={`${scopeKey(scope)}:${reign.key}`}
                      direction="row"
                      gap={1}
                      flexWrap="wrap"
                      alignItems="center"
                    >
                      <Typography>
                        {scope.region_name} · {scope.kind} · {reign.trainer_name} ·{' '}
                        {reign.starts_on} → {reign.ends_on ?? 'ongoing'}
                      </Typography>
                      <Button
                        disabled={busy || rawDirty}
                        onClick={() => setEditingReign({ scope, reign })}
                      >
                        Edit reign dates / identity
                      </Button>
                      {(['acquisition', 'ending'] as const).map((role) => {
                        const link: ReignLink = {
                          scope: { kind: scope.kind, region_id: scope.region_id },
                          key: reign.key,
                          role,
                        };
                        return (
                          <FormControlLabel
                            key={role}
                            label={
                              role === 'acquisition'
                                ? 'This tour starts the reign'
                                : 'This tour ends the reign'
                            }
                            control={
                              <Checkbox
                                checked={draft.reign_links.some(
                                  (existing) => linkKey(existing) === linkKey(link),
                                )}
                                disabled={busy}
                                onChange={(_, checked) =>
                                  change({
                                    ...draft,
                                    reign_links: checked
                                      ? [...draft.reign_links, link]
                                      : draft.reign_links.filter(
                                          (existing) => linkKey(existing) !== linkKey(link),
                                        ),
                                  })
                                }
                              />
                            }
                          />
                        );
                      })}
                    </Stack>
                  )),
                )}
                {draft.reign_links.map((link) => (
                  <Stack key={linkKey(link)} direction="row" gap={1} alignItems="center">
                    <Typography>{linkKey(link)}</Typography>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        change({
                          ...draft,
                          reign_links: draft.reign_links.filter(
                            (existing) => linkKey(existing) !== linkKey(link),
                          ),
                        })
                      }
                    >
                      Remove link
                    </Button>
                  </Stack>
                ))}
                {draft.reigns && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          'Detach the proposed reign edits and all tour/reign links? Existing saved history changes only after another explicit review/confirmation.',
                        )
                      )
                        change({ ...draft, reigns: null, reign_links: [], reign_mode: undefined });
                    }}
                  >
                    Detach reign changes and links
                  </Button>
                )}
              </Stack>
            </details>
          </Paper>
          {editingReign && (
            <ReignEditor
              reign={editingReign.reign}
              issues={[]}
              onClose={() => setEditingReign(null)}
              onSave={(reign) => {
                change({
                  ...draft,
                  reigns: draft.reigns
                    ? {
                        ...draft.reigns,
                        scopes: draft.reigns.scopes.map((scope) =>
                          scopeKey(scope) === scopeKey(editingReign.scope)
                            ? {
                                ...scope,
                                reigns: scope.reigns.map((row) =>
                                  row.key === reign.key ? reign : row,
                                ),
                              }
                            : scope,
                        ),
                      }
                    : null,
                });
                setEditingReign(null);
              }}
            />
          )}
          <Paper sx={{ p: 2 }}>
            <details>
              <summary>
                Advanced exact JSON (Cup links, historical venue metadata, partial authored battle
                rows)
              </summary>
              <TextField
                fullWidth
                multiline
                minRows={10}
                maxRows={25}
                label="Editable proposal JSON"
                value={raw}
                disabled={busy}
                sx={{ mt: 2 }}
                onChange={(event) => {
                  setRaw(event.target.value);
                  setInputDirty(true);
                  setReview(null);
                  setConfirmed(false);
                }}
              />
              <Button
                disabled={busy || !rawDirty}
                onClick={() =>
                  void perform(async () => {
                    const imported = await importTour(JSON.parse(raw) as unknown);
                    if (imported.record.tour.id !== context.targetId)
                      throw new Error('Do not change the target tour id in this editor');
                    replaceDraft(imported);
                  })
                }
              >
                Use edited JSON
              </Button>
            </details>
          </Paper>
          <Typography variant="h6" component="h2">
            3. Review and save
          </Typography>
          <Button
            variant="contained"
            disabled={busy || stale}
            onClick={() => {
              if (rawDirty) {
                setFailure(
                  'Use the edited JSON before reviewing; the current proposal was not changed.',
                );
                return;
              }
              setReview(null);
              setConfirmed(false);
              setNewVenuesConfirmed(false);
              reviewing.mutate(draft);
            }}
          >
            {reviewing.isPending ? 'Reviewing…' : 'Review exact proposal'}
          </Button>
        </>
      )}
      {review && (
        <Paper sx={{ p: 2 }}>
          <Stack spacing={2}>
            <Typography variant="h6" component="h3">
              Review — no changes saved yet
            </Typography>
            <Typography>
              Detail coverage: {review.coverage.known}/{review.coverage.total} known battle rows ·{' '}
              {review.coverage.mode}. Unknown entries are not invented.
            </Typography>
            {review.draft.reign_mode === 'unfinished' && (
              <Alert severity="info">
                Save includes the reviewed title transfer as unfinished history. Unknown dates
                remain unknown. Exact-date reigns and current league holders will not change.
              </Alert>
            )}
            {!!review.issues.length && (
              <Box ref={errors} role="alert" tabIndex={-1} aria-label="Tour validation errors">
                <Typography color="error">Resolve these issues:</Typography>
                {review.issues.map((issue, index) => (
                  <Box key={index}>
                    <Button
                      color="error"
                      sx={{ textTransform: 'none', textAlign: 'left' }}
                      onClick={() => {
                        const sectionId = issue.field.startsWith('reign')
                          ? review.draft.reign_mode === 'unfinished'
                            ? 'tour-title-change'
                            : 'tour-reign-editor'
                          : 'tour-record-editor';
                        const section = document.getElementById(sectionId);
                        if (sectionId === 'tour-reign-editor')
                          section?.querySelector('details')?.setAttribute('open', '');
                        if (issue.field.startsWith('record.battles'))
                          document.getElementById('tour-battle-details')?.setAttribute('open', '');
                        if (issue.field.startsWith('record.stops') || issue.field === 'new_venues')
                          document.getElementById('tour-venue-details')?.setAttribute('open', '');
                        section?.focus();
                      }}
                    >
                      {issue.field}: {issue.message}
                    </Button>
                  </Box>
                ))}
              </Box>
            )}
            {review.warnings.map((warning) => (
              <Typography key={warning} variant="body2" color="text.secondary">
                {warning}
              </Typography>
            ))}
            <TourCalendar review={review} names={displayNames} />
            {!!review.calendar.length && (
              <Button
                disabled={busy}
                onClick={() => {
                  if (
                    !draft ||
                    !window.confirm(
                      'Replace date/slot fields with this proposed calendar? Battle W/L, scores and supplied venues will remain unchanged.',
                    )
                  )
                    return;
                  change({
                    ...draft,
                    record: {
                      ...draft.record,
                      dates_source: 'generated',
                      tour: {
                        ...draft.record.tour,
                        ends_on: review.calendar[review.calendar.length - 1].date,
                      },
                      stops: draft.record.stops.map((stop) => ({
                        ...stop,
                        scheduled_on:
                          review.calendar.find((day) => day.stop_ordinal === stop.ordinal)?.date ??
                          null,
                      })),
                      battles: draft.record.battles.map((battle) => {
                        const day = review.calendar.find(
                          (day) =>
                            day.series_ordinal === battle.series_ordinal &&
                            day.games.some((game) => game.ordinal === battle.ordinal),
                        );
                        return day
                          ? {
                              ...battle,
                              stop_ordinal: day.stop_ordinal!,
                              daily_slot: day.games.find((game) => game.ordinal === battle.ordinal)!
                                .daily_slot,
                            }
                          : battle;
                      }),
                    },
                  });
                }}
              >
                Use reviewed calendar for dates/slots
              </Button>
            )}
            {review.titleReview?.projections.map((projection) => (
              <Alert key={scopeKey(projection)} severity={projection.changed ? 'warning' : 'info'}>
                {scopeKey(projection)} current holders: {projection.before.join(', ') || 'vacant'} →{' '}
                {projection.after.join(', ') || 'vacant'}
              </Alert>
            ))}
            <details>
              <summary>Exact before/after records and reign edits</summary>
              <Box
                component="pre"
                sx={{
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  maxHeight: 420,
                  overflow: 'auto',
                }}
              >
                {JSON.stringify(
                  {
                    before: review.before,
                    before_links: review.before_links,
                    after: review.draft,
                    reign_edits: review.titleReview?.edits ?? [],
                  },
                  null,
                  2,
                )}
              </Box>
            </details>
            <Typography variant="body2">
              Editing a saved tour replaces its reviewed child ledger; its tour id and unchanged
              current-title holder ids remain stable.
            </Typography>
            {!!review.draft.new_venues?.length && (
              <FormControlLabel
                label={`Create these ${review.draft.new_venues.length} explicitly reviewed NEW stadium records as part of this save.`}
                control={
                  <Checkbox
                    checked={newVenuesConfirmed}
                    disabled={busy || !review.canApply}
                    onChange={(_, checked) => setNewVenuesConfirmed(checked)}
                  />
                }
              />
            )}
            <FormControlLabel
              label="I approve these exact results, dates, venue snapshots and any displayed reign/projection changes."
              control={
                <Checkbox
                  checked={confirmed}
                  disabled={busy || !review.canApply}
                  onChange={(_, checked) => setConfirmed(checked)}
                />
              }
            />
            <Button
              variant="contained"
              disabled={
                busy ||
                !review.canApply ||
                !confirmed ||
                (!!review.draft.new_venues?.length && !newVenuesConfirmed)
              }
              onClick={() => applying.mutate(review)}
            >
              {applying.isPending ? 'Saving…' : 'Save exact reviewed tour'}
            </Button>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
