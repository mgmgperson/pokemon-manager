import { useState } from 'react';
import { Alert, Button, Paper, TextField, Typography } from '@mui/material';
import type { ReignDraft, ScopeKey } from '../titleHistoryData';
import ReignEditor from '../ReignEditor';
import { withEditedReign, type TourContext, type TourDraft } from './tourData';
import TourReignLinks from './TourReignLinks';
import TourResultsEditor from './TourResultsEditor';
import TourTitleChange from './TourTitleChange';

interface Props {
  context: TourContext;
  draft: TourDraft;
  /** Remounts editors with local state when the draft is replaced wholesale. */
  editorRevision: number;
  names: Record<string, string>;
  disabled: boolean;
  /** The draft was made against an older save context. */
  stale: boolean;
  raw: string;
  /** The raw JSON has edits not yet applied to the draft. */
  rawDirty: boolean;
  onChange: (draft: TourDraft) => void;
  onEdited: () => void;
  onBusy: (busy: boolean) => void;
  run: (work: () => Promise<void>) => Promise<void>;
  onRaw: (raw: string) => void;
  onApplyJson: () => void;
}

function OutcomeNotes({ draft }: Readonly<{ draft: TourDraft }>): React.JSX.Element | null {
  const tour = draft.record.tour;
  if (tour.purpose !== 'title') return null;
  if (tour.winner_id === tour.trainer_a_id) {
    if (draft.reigns) return null;
    return (
      <Alert severity="info">
        Successful defense: no title changes. Keep the existing reigns; you can go straight to
        reviewing and saving the tour.
      </Alert>
    );
  }
  return (
    <Alert severity="info">
      The challenger won. Use Title change below to record the transfer while keeping unknown dates.
      Saving results alone does not change title history or league holders.
    </Alert>
  );
}

function TourJsonEditor({
  raw,
  dirty,
  disabled,
  onRaw,
  onUse,
}: Readonly<{
  raw: string;
  dirty: boolean;
  disabled: boolean;
  onRaw: (raw: string) => void;
  onUse: () => void;
}>): React.JSX.Element {
  return (
    <Paper sx={{ p: 2 }}>
      <details>
        <summary>
          Advanced exact JSON (historical venue metadata, partial authored battle rows)
        </summary>
        <TextField
          fullWidth
          multiline
          minRows={10}
          maxRows={25}
          label="Editable proposal JSON"
          value={raw}
          disabled={disabled}
          sx={{ mt: 2 }}
          onChange={(event) => onRaw(event.target.value)}
        />
        <Button disabled={disabled || !dirty} onClick={onUse}>
          Use edited JSON
        </Button>
      </details>
    </Paper>
  );
}

/** Step 2: every way to adjust a generated proposal before review. */
export default function TourDraftEditor({
  context,
  draft,
  editorRevision,
  names,
  disabled,
  stale,
  raw,
  rawDirty,
  onChange,
  onEdited,
  onBusy,
  run,
  onRaw,
  onApplyJson,
}: Readonly<Props>): React.JSX.Element {
  const [editingReign, setEditingReign] = useState<{ scope: ScopeKey; reign: ReignDraft } | null>(
    null,
  );
  const tour = draft.record.tour;
  return (
    <>
      <Typography variant="h5" component="h2">
        2. Review your generated tour
      </Typography>
      <OutcomeNotes draft={draft} />
      {rawDirty && (
        <Alert severity="info">
          Use the edited JSON below before making other proposal edits. Your pending JSON has not
          replaced the current draft.
        </Alert>
      )}
      <TourResultsEditor
        context={context}
        draft={draft}
        editorRevision={editorRevision}
        names={names}
        disabled={disabled || rawDirty}
        locked={stale}
        onChange={onChange}
        onEdited={onEdited}
        onBusy={onBusy}
        run={run}
      />
      {tour.purpose === 'title' && tour.winner_id === tour.trainer_b_id && (
        <Paper sx={{ p: 2 }} id="tour-title-change" tabIndex={-1}>
          <TourTitleChange
            context={context}
            draft={draft}
            disabled={disabled || rawDirty || stale}
            onUse={onChange}
            onBusy={onBusy}
            onEdit={(scope, reign) => setEditingReign({ scope, reign })}
          />
        </Paper>
      )}
      <TourReignLinks
        context={context}
        draft={draft}
        disabled={disabled}
        stale={stale}
        rawDirty={rawDirty}
        onChange={onChange}
        onBusy={onBusy}
        run={run}
        onEditReign={(scope, reign) => setEditingReign({ scope, reign })}
      />
      {editingReign && (
        <ReignEditor
          reign={editingReign.reign}
          issues={[]}
          onClose={() => setEditingReign(null)}
          onSave={(reign) => {
            onChange(withEditedReign(draft, editingReign.scope, reign));
            setEditingReign(null);
          }}
        />
      )}
      <TourJsonEditor
        raw={raw}
        dirty={rawDirty}
        disabled={disabled}
        onRaw={onRaw}
        onUse={onApplyJson}
      />{' '}
    </>
  );
}
