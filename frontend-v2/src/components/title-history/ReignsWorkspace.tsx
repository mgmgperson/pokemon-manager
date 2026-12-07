import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Paper, Stack, Typography } from '@mui/material';
import {
  applyTitles,
  exportTitleDraft,
  fetchTitleScope,
  importTitleFile,
  mergeReignRows,
  reviewTitles,
  scopeKey,
  titleError,
  type ReignDraft,
  type SavedTitleDraft,
  type ScopeDraft,
  type ScopeKey,
  type TitleDraft,
  type TitleImport,
  type TitleOverview,
  type TitleReview,
} from './titleHistoryData';
import ReignEditor from './ReignEditor';
import StaleContextAlert from './common/StaleContextAlert';
import AutosaveWarning from './common/AutosaveWarning';
import FileButton from './common/FileButton';
import JsonDetails from './common/JsonDetails';
import { useBrowserAutosave } from './common/useBrowserAutosave';
import { useLeaveGuard } from './common/useLeaveGuard';
import { useTask } from './common/useTask';
import SavedHistoryPanel from './reigns/SavedHistoryPanel';
import ScopeDraftList from './reigns/ScopeDraftList';
import ScopeEditor from './reigns/ScopeEditor';
import TimelineLoader from './reigns/TimelineLoader';
import TitleReviewPanel from './reigns/TitleReviewPanel';
import {
  draftAfterApply,
  readStoredTitleDraft,
  titleDraftStorageKey,
  withoutScopeIndex,
  reignIssues,
  withReign,
  type ReviewedRows,
} from './reigns/reignsDraft';

interface Props {
  context: TitleOverview;
  onRefresh: () => Promise<TitleOverview>;
}

/** Query keys whose data can change when title history is saved. */
const TITLE_DEPENDENT_QUERIES = [
  'title-history',
  'leagueData',
  'trainers',
  'trainer',
  'trainer-directory',
  'trainer-management',
  'trainer-rating-leaderboard',
  'regions',
  'region',
];

const allIndexes = (draft: TitleDraft): number[] => draft.scopes.map((_, index) => index);

export default function ReignsWorkspace({
  context,
  onRefresh,
}: Readonly<Props>): React.JSX.Element {
  const [initial] = useState(() => readStoredTitleDraft(context));
  const [draft, setDraft] = useState(initial.draft);
  const [included, setIncluded] = useState(() => allIndexes(initial.draft));
  const [selected, setSelected] = useState(0);
  const [editing, setEditing] = useState<ReignDraft | null>(null);
  const [review, setReview] = useState<TitleReview | null>(null);
  const [reviewedRows, setReviewedRows] = useState<ReviewedRows | null>(null);
  const [message, setMessage] = useState('');
  const [loadedRevision, setLoadedRevision] = useState<number | null>(null);
  const [unparsed, setUnparsed] = useState<TitleImport['unparsed']>([]);
  // Remounts the scope editor so its search and row selection start fresh.
  const [editorRevision, setEditorRevision] = useState(0);
  const task = useTask();
  const queryClient = useQueryClient();
  const autosave = useBrowserAutosave(
    titleDraftStorageKey(context.saveKey),
    draft,
    true,
    initial.error,
  );
  const reviewMutation = useMutation({ mutationFn: reviewTitles, onSuccess: setReview });
  const applyMutation = useMutation({
    mutationFn: applyTitles,
    onSuccess: async (result) => {
      setDraft((previous) => draftAfterApply(previous, result, reviewedRows, included));
      setReviewedRows(null);
      setIncluded([]);
      openScope(0);
      setReview(null);
      setMessage(
        `Saved ${result.saved} reigns across ${result.adopted} authoritative scopes. Other local scope drafts are retained.`,
      );
      await Promise.all(
        TITLE_DEPENDENT_QUERIES.map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  const busy = task.working || reviewMutation.isPending || applyMutation.isPending;
  const stale = draft.snapshot !== context.snapshot;
  const scope = draft.scopes[selected] as ScopeDraft | undefined;
  useLeaveGuard(
    draft.scopes.length > 0,
    busy,
    'Leave title history? Local scope drafts are retained in this browser; export JSON if local autosave failed.',
  );

  function change(next: TitleDraft): void {
    setDraft(next);
    setReview(null);
    setMessage('');
    task.setFailure('');
    reviewMutation.reset();
    applyMutation.reset();
  }
  function openScope(index: number): void {
    setSelected(index);
    setEditorRevision((previous) => previous + 1);
  }
  /** Replaces the whole browser draft, e.g. from an import or the saved version. */
  function replaceAll(next: TitleImport, notices: string[]): void {
    change(next.draft);
    setUnparsed(next.unparsed);
    setIncluded(allIndexes(next.draft));
    openScope(0);
    setMessage(notices.join(' '));
  }
  function updateScope(next: ScopeDraft): void {
    change({
      ...draft,
      scopes: draft.scopes.map((entry, index) => (index === selected ? next : entry)),
    });
  }
  function startReview(reviewDraft: TitleDraft, rows: ReviewedRows | null): void {
    setReviewedRows(rows);
    setReview(null);
    reviewMutation.mutate(reviewDraft);
  }
  const loadTimeline = (key: ScopeKey): Promise<void> =>
    task.run(async () => {
      const loaded = await fetchTitleScope(key);
      if (loaded.saveKey !== draft.saveKey || loaded.snapshot !== draft.snapshot)
        throw new Error('Save context changed. Refresh and inspect it before loading.');
      const index = draft.scopes.findIndex((entry) => scopeKey(entry) === scopeKey(key));
      if (index >= 0) {
        openScope(index);
        return;
      }
      change({ ...draft, scopes: [...draft.scopes, loaded.scope] });
      setIncluded([...included, draft.scopes.length]);
      openScope(draft.scopes.length);
    });
  /** Reviews only the chosen rows, merged into the saved timeline of their scope. */
  const reviewRows = (current: ScopeDraft, keys: string[]): Promise<void> =>
    task.run(async () => {
      const canonical = await fetchTitleScope(current);
      if (canonical.snapshot !== draft.snapshot || canonical.saveKey !== draft.saveKey)
        throw new Error('Save context changed; refresh it first.');
      const rows = current.reigns.filter((entry) => keys.includes(entry.key));
      const reigns = mergeReignRows(canonical.scope.reigns, rows, false);
      startReview(
        { ...draft, scopes: [{ ...canonical.scope, reigns }] },
        {
          scope: scopeKey(current),
          keys: [...keys],
        },
      );
    });
  const importFile = (file: File): void => {
    if (
      draft.scopes.length &&
      !window.confirm(
        'Replace local scope drafts with this import? Export first to keep them. Saved history is not changed by import.',
      )
    )
      return;
    void task.run(async () => {
      const imported = await importTitleFile(file);
      replaceAll(imported, imported.notices);
    });
  };
  const removeScope = (): void => {
    if (
      !window.confirm(
        'Remove this scope from local drafts only? Saved history will not be changed.',
      )
    )
      return;
    change({ ...draft, scopes: draft.scopes.filter((_, index) => index !== selected) });
    setIncluded(withoutScopeIndex(included, selected));
    openScope(0);
  };
  const selectIssue = (issue: TitleReview['issues'][number]): void => {
    const index = draft.scopes.findIndex((entry) => scopeKey(entry) === issue.scope);
    if (index < 0) return;
    setSelected(index);
    const row = draft.scopes[index].reigns.find((entry) => entry.key === issue.key);
    if (row) setEditing(row);
    else requestAnimationFrame(() => document.getElementById('scope-editor')?.focus());
  };
  const trainerName = (id: number): string | undefined =>
    context.scopes.flatMap((entry) => entry.current).find((trainer) => trainer.id === id)?.name ??
    draft.scopes.flatMap((entry) => entry.reigns).find((reign) => reign.trainer_id === id)
      ?.trainer_name;
  const apiError = reviewMutation.error ?? applyMutation.error;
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
      <AutosaveWarning
        autosave={autosave}
        confirmMessage="Allow the current local draft to replace the stored cache? Export anything you need first."
        label="Enable local autosave"
      />
      {(task.failure || apiError) && (
        <Alert severity="error">{task.failure || titleError(apiError)}</Alert>
      )}
      {message && <Alert severity="success">{message}</Alert>}
      <SavedHistoryPanel
        saveKey={context.saveKey}
        draft={draft}
        unparsed={unparsed}
        loadedRevision={loadedRevision}
        busy={busy}
        run={task.run}
        onLoad={(saved: SavedTitleDraft) => {
          replaceAll(saved.history, saved.history.notices);
          setLoadedRevision(saved.revision);
        }}
        onSaved={(saved: SavedTitleDraft) => {
          setDraft(saved.history.draft);
          setLoadedRevision(saved.revision);
          setMessage(
            `Unfinished history saved (version ${saved.revision}). Years and held records retained; current titles unchanged. Tour lookup can use this version.`,
          );
        }}
      />
      {stale && (
        <StaleContextAlert
          disabled={busy}
          confirmMessage="Use the refreshed save context for these drafts? Inspect current holders below first. Review will show all removals and replacements before saving."
          onAccept={() => change({ ...draft, snapshot: context.snapshot })}
        >
          The saved context differs from this draft. Inspect the current holders/timelines, then
          explicitly accept refreshed context and review again. Draft values have not been replaced.
        </StaleContextAlert>
      )}
      <Stack direction="row" gap={1} flexWrap="wrap">
        <FileButton
          label="Import history text / draft JSON"
          accept=".txt,.json,text/plain,application/json"
          disabled={busy}
          onFile={importFile}
        />
        <Button disabled={busy} onClick={() => exportTitleDraft(draft, unparsed)}>
          Export draft JSON
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void task.run(async () => {
              await onRefresh();
              setReview(null);
            })
          }
        >
          Refresh saved context
        </Button>
      </Stack>
      {unparsed.length > 0 && (
        <Paper sx={{ p: 2 }}>
          <JsonDetails
            summary={`${unparsed.length} unparsed source lines retained for inspection`}
            text={unparsed.map((line) => `${line.line}: ${line.text}`).join('\n')}
            maxHeight={240}
          />
        </Paper>
      )}
      <TimelineLoader
        context={context}
        disabled={busy}
        stale={stale}
        onLoad={(key) => void loadTimeline(key)}
      />
      {draft.scopes.length === 0 ? (
        <Alert severity="info">
          Import your source file or load a timeline above. Nothing has been imported automatically.
        </Alert>
      ) : (
        <>
          <ScopeDraftList
            scopes={draft.scopes}
            included={included}
            selected={selected}
            disabled={busy}
            onInclude={(index, include) => {
              setIncluded(
                include ? [...included, index] : included.filter((value) => value !== index),
              );
              setReview(null);
            }}
            onSelect={openScope}
          />
          {scope && (
            <ScopeEditor
              key={`${selected}:${editorRevision}`}
              context={context}
              scope={scope}
              disabled={busy}
              stale={stale}
              onChange={updateScope}
              onRemoveScope={removeScope}
              onEdit={setEditing}
              onReviewRows={(keys) => void reviewRows(scope, keys)}
            />
          )}
          <Button
            variant="contained"
            disabled={busy || included.length === 0 || stale}
            onClick={() =>
              startReview(
                { ...draft, scopes: draft.scopes.filter((_, index) => included.includes(index)) },
                null,
              )
            }
          >
            {reviewMutation.isPending
              ? 'Reviewing…'
              : `Review ${included.length} complete scope(s) for finalization / adoption`}
          </Button>
        </>
      )}
      {review && (
        <TitleReviewPanel
          key={review.nonce}
          review={review}
          disabled={busy}
          saving={applyMutation.isPending}
          nameOf={trainerName}
          onSelectIssue={selectIssue}
          onApply={() => applyMutation.mutate(review)}
        />
      )}
      {editing && scope && (
        <ReignEditor
          key={editing.key}
          reign={editing}
          issues={reignIssues(review, scope, editing.key)}
          onClose={() => setEditing(null)}
          onSave={(reign) => {
            updateScope(withReign(scope, reign));
            setEditing(null);
          }}
        />
      )}
    </Stack>
  );
}
