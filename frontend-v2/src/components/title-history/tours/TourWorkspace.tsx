import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Stack, Typography } from '@mui/material';
import { fetchTitleTrainerOptions, MAX_IMPORT_BYTES, titleError } from '../titleHistoryData';
import {
  applyTour,
  exportTour,
  generateTour,
  importTour,
  initialTourBrief,
  reviewTour,
  withReviewedCalendar,
  type TourBrief,
  type TourContext,
  type TourDraft,
  type TourReview,
} from './tourData';
import AutosaveWarning from '../common/AutosaveWarning';
import FileButton from '../common/FileButton';
import StaleContextAlert from '../common/StaleContextAlert';
import { useBrowserAutosave, type BrowserAutosave } from '../common/useBrowserAutosave';
import { useLeaveGuard } from '../common/useLeaveGuard';
import { useTask } from '../common/useTask';
import TourDraftEditor from './TourDraftEditor';
import TourInputsPanel from './TourInputsPanel';
import TourReviewPanel from './TourReviewPanel';

interface Props {
  context: TourContext;
  onRefresh: () => Promise<TourContext>;
  onDirty: (dirty: boolean) => void;
  onOpen: (id: number) => void;
}

/** Query keys whose data can change when a tour is saved. */
const TOUR_DEPENDENT_QUERIES = [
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
];

const LEAVE_MESSAGE =
  'Leave the tour editor? Generated drafts are retained locally; export JSON to keep a portable copy. Unsent inputs are not saved.';

const draftJson = (draft: TourDraft | null): string =>
  draft ? JSON.stringify(draft, null, 2) : '';

async function fetchTrainerNames(ids: readonly number[]): Promise<Record<number, string>> {
  const names: Record<number, string> = {};
  await Promise.all(
    ids.map(async (id) => {
      const name = (await fetchTitleTrainerOptions('', id)).find(
        (trainer) => trainer.id === id,
      )?.name;
      if (name !== undefined) names[id] = name;
    }),
  );
  return names;
}

/** Restores this editor's browser-saved proposal, if any; it must target the same tour. */
async function readStoredTour(
  storageKey: string,
  saveKey: string,
  targetId: number | null,
): Promise<TourDraft | null> {
  const stored = localStorage.getItem(storageKey);
  if (!stored) return null;
  const restored = await importTour(JSON.parse(stored) as unknown);
  if (restored.saveKey !== saveKey || restored.record.tour.id !== targetId)
    throw new Error('Stored proposal target does not match this editor');
  return restored;
}

/** Parses tour JSON and checks it edits the tour this editor is open on. */
async function importTargetTour(
  json: string,
  targetId: number | null,
  mismatch: string,
): Promise<TourDraft> {
  const imported = await importTour(JSON.parse(json) as unknown);
  if (imported.record.tour.id !== targetId) throw new Error(mismatch);
  return imported;
}

/** Names for the draft's two participants, looked up when the author's choices lack them. */
function useParticipantNames(
  draft: TourDraft | null,
  names: Record<string, string>,
): Record<string, string> {
  const participants = [draft?.record.tour.trainer_a_id, draft?.record.tour.trainer_b_id];
  const identities = useQuery({
    queryKey: ['trainer-options', 'tour-record', ...participants],
    enabled: participants.every((id) => id !== undefined),
    queryFn: () => fetchTrainerNames(participants.filter((id) => id !== undefined)),
    retry: false,
  });
  return { ...names, ...identities.data };
}

/**
 * The browser copy of this editor's proposal: restored once per tour target, then kept in
 * step with the draft. A failed restore pauses autosave so the stored copy is not overwritten.
 */
function useStoredTourDraft(
  context: TourContext,
  draft: TourDraft | null,
  onRestore: (draft: TourDraft) => void,
): { restoring: boolean; autosave: BrowserAutosave } {
  const { saveKey, targetId } = context;
  const storageKey = `tour-proposal:${saveKey}:${String(targetId ?? 'new')}:v1`;
  const [restoring, setRestoring] = useState(true);
  const autosave = useBrowserAutosave(storageKey, draft, !restoring);
  const { pauseAutosave } = autosave;
  const restore = useRef(onRestore);
  useEffect(() => {
    restore.current = onRestore;
  });
  useEffect(() => {
    let cancelled = false;
    readStoredTour(storageKey, saveKey, targetId)
      .then((restored) => {
        if (!cancelled && restored) restore.current(restored);
      })
      .catch((error: unknown) => {
        if (!cancelled)
          pauseAutosave(
            `Local recovery failed: ${titleError(error)}. The stored cache was not overwritten.`,
          );
      })
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, [storageKey, saveKey, targetId, pauseAutosave]);
  return { restoring, autosave };
}

function TourStatus({
  context,
  failure,
  notice,
  savedId,
  onOpen,
}: Readonly<{
  context: TourContext;
  failure: string;
  notice: string;
  savedId: number | null;
  onOpen: (id: number) => void;
}>): React.JSX.Element {
  return (
    <>
      <Typography>Save date: {context.gameDate}</Typography>
      {!context.schemaReady && (
        <Alert severity="info">
          Drafts, generation, review and export work on this save. Saving requires the planned
          schema migration; this tool never migrates it.
        </Alert>
      )}
      {failure && <Alert severity="error">{failure}. Your inputs/proposal were retained.</Alert>}
      {notice && (
        <Alert severity="success">
          {notice}
          {savedId !== null && <Button onClick={() => onOpen(savedId)}>Open saved tour</Button>}
        </Alert>
      )}
    </>
  );
}

function TourToolbar({
  draft,
  savedDraft,
  disabled,
  onRefresh,
  onImport,
  onReload,
}: Readonly<{
  draft: TourDraft | null;
  savedDraft: TourDraft | null;
  disabled: boolean;
  onRefresh: () => void;
  onImport: (file: File) => void;
  onReload: () => void;
}>): React.JSX.Element {
  return (
    <Stack direction="row" gap={1} flexWrap="wrap">
      <Button disabled={disabled} onClick={onRefresh}>
        Refresh
      </Button>
      <FileButton
        label="Import JSON"
        accept=".json,application/json"
        disabled={disabled}
        onFile={onImport}
      />
      <Button disabled={disabled || !draft} onClick={() => draft && exportTour(draft)}>
        Export JSON
      </Button>
      {savedDraft && !draft && (
        <Button disabled={disabled} onClick={onReload}>
          Reload saved record
        </Button>
      )}
    </Stack>
  );
}

export default function TourWorkspace({
  context,
  onRefresh,
  onDirty,
  onOpen,
}: Readonly<Props>): React.JSX.Element {
  const [brief, setBrief] = useState(() => initialTourBrief(context));
  const [names, setNames] = useState(context.trainerNames);
  const [draft, setDraft] = useState<TourDraft | null>(context.draft);
  const [editorRevision, setEditorRevision] = useState(0);
  const [raw, setRaw] = useState(draftJson(context.draft));
  const [review, setReview] = useState<TourReview | null>(null);
  const [childBusy, setChildBusy] = useState(false);
  const [inputDirty, setInputDirty] = useState(false);
  const [draftControlsDirty, setDraftControlsDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const [savedId, setSavedId] = useState<number | null>(null);
  const task = useTask();
  const { restoring, autosave } = useStoredTourDraft(context, draft, (restored) => {
    setDraft(restored);
    setRaw(draftJson(restored));
  });
  const client = useQueryClient();
  const displayNames = useParticipantNames(draft, names);

  const generation = useMutation({
    mutationFn: () => generateTour(context, brief),
    onSuccess: replaceDraft,
  });
  const reviewing = useMutation({ mutationFn: reviewTour, onSuccess: setReview });
  const applying = useMutation({
    mutationFn: (approval: { review: TourReview; confirmNewVenues: boolean }) =>
      applyTour(approval.review, approval.confirmNewVenues),
    onSuccess: async (result) => {
      setSavedId(result.tourId);
      setDraft(null);
      setRaw('');
      setReview(null);
      setInputDirty(false);
      setDraftControlsDirty(false);
      setNotice(`Saved exact reviewed tour #${String(result.tourId)}.`);
      await Promise.all(
        TOUR_DEPENDENT_QUERIES.map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });

  const busy =
    restoring ||
    task.working ||
    childBusy ||
    generation.isPending ||
    reviewing.isPending ||
    applying.isPending;
  const rawDirty = raw !== draftJson(draft);
  const stale = !!draft && draft.snapshot !== context.snapshot;
  const dirty =
    inputDirty || draftControlsDirty || rawDirty ||
    (!!draft && JSON.stringify(draft) !== JSON.stringify(context.draft));
  useLeaveGuard(dirty, busy, LEAVE_MESSAGE);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  function change(value: TourDraft | null): void {
    setDraft(value);
    setRaw(draftJson(value));
    setReview(null);
    task.setFailure('');
    setNotice('');
    setSavedId(null);
    reviewing.reset();
    applying.reset();
  }
  function replaceDraft(value: TourDraft | null): void {
    setEditorRevision((previous) => previous + 1);
    change(value);
  }
  function resetInputs(): void {
    setBrief(initialTourBrief(context));
    setInputDirty(false);
    generation.reset();
  }
  function editBrief(value: TourBrief): void {
    setBrief(value);
    setInputDirty(true);
    setReview(null);
  }
  function editRaw(value: string): void {
    setRaw(value);
    setReview(null);
  }
  function importFile(file: File): void {
    if (draft && !window.confirm('Replace this local proposal? Export it first if needed.')) return;
    void task.run(async () => {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('Draft must be under 1.5 MB');
      replaceDraft(
        await importTargetTour(
          await file.text(),
          context.targetId,
          'Open the matching saved tour first, or New tour for a new proposal',
        ),
      );
    });
  }
  function applyEditedJson(): void {
    void task.run(async () => {
      replaceDraft(
        await importTargetTour(
          raw,
          context.targetId,
          'Do not change the target tour id in this editor',
        ),
      );
    });
  }
  function adoptRefreshedContext(): void {
    if (!draft) return;
    if (draft.reigns && draft.reigns.saveKey !== context.saveKey) {
      task.setFailure('Attached reign changes belong to another save.');
      return;
    }
    if (
      !window.confirm(
        'Use the refreshed save context? Inspect current saved records before re-reviewing all edits.',
      )
    )
      return;
    change({
      ...draft,
      snapshot: context.snapshot,
      reigns: draft.reigns ? { ...draft.reigns, snapshot: context.titleSnapshot } : null,
    });
  }
  function startReview(current: TourDraft): void {
    if (rawDirty) {
      task.setFailure(
        'Use the edited JSON before reviewing; the current proposal was not changed.',
      );
      return;
    }
    setReview(null);
    reviewing.mutate(current);
  }

  const apiError = generation.error ?? reviewing.error ?? applying.error;
  const failure = task.failure || (apiError ? titleError(apiError) : '');
  return (
    <Stack spacing={2}>
      <TourStatus
        context={context}
        failure={failure}
        notice={notice}
        savedId={savedId}
        onOpen={onOpen}
      />
      <AutosaveWarning
        autosave={autosave}
        disabled={busy}
        label="Enable autosave"
        confirmMessage="Let the current proposal replace the local cache? Export anything you need first."
      />
      <TourToolbar
        draft={draft}
        savedDraft={context.draft}
        disabled={busy}
        onRefresh={() =>
          void task.run(async () => {
            await onRefresh();
            setReview(null);
          })
        }
        onImport={importFile}
        onReload={() => replaceDraft(context.draft)}
      />
      {stale && (
        <StaleContextAlert disabled={busy} onAccept={adoptRefreshedContext}>
          Context changed. Local result/date/venue edits were not replaced. Refresh and inspect
          before re-review.
        </StaleContextAlert>
      )}
      <TourInputsPanel
        context={context}
        brief={brief}
        names={names}
        hasDraft={!!draft}
        disabled={busy}
        generating={generation.isPending}
        onBrief={editBrief}
        onName={(id, name) => setNames((previous) => ({ ...previous, [id]: name }))}
        onEdited={() => setInputDirty(true)}
        onReset={resetInputs}
        onBusy={setChildBusy}
        onGenerate={() => generation.mutate()}
      />
      {draft && (
        <>
          <TourDraftEditor
            context={context}
            draft={draft}
            editorRevision={editorRevision}
            names={displayNames}
            disabled={busy}
            stale={stale}
            raw={raw}
            rawDirty={rawDirty}
            onChange={change}
            onEdited={() => setDraftControlsDirty(true)}
            onBusy={setChildBusy}
            run={task.run}
            onRaw={editRaw}
            onApplyJson={applyEditedJson}
          />
          <Typography variant="h6" component="h2">
            3. Review and save
          </Typography>
          <Button variant="contained" disabled={busy || stale} onClick={() => startReview(draft)}>
            {reviewing.isPending ? 'Reviewing…' : 'Review tour'}
          </Button>
        </>
      )}
      {review && (
        <TourReviewPanel
          review={review}
          disabled={busy}
          saving={applying.isPending}
          names={displayNames}
          onUseCalendar={() => draft && change(withReviewedCalendar(draft, review.calendar))}
          onApply={(confirmNewVenues) => applying.mutate({ review, confirmNewVenues })}
        />
      )}
    </Stack>
  );
}
