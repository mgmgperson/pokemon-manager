import { useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, Paper, Stack, Typography } from '@mui/material';
import HolderProjections from '../common/HolderProjections';
import IssueList from '../common/IssueList';
import JsonDetails from '../common/JsonDetails';
import { TourCalendar } from './TourRecordEditor';
import type { TourDraft, TourReview } from './tourData';

interface Props {
  review: TourReview;
  disabled: boolean;
  saving: boolean;
  names: Record<string, string>;
  onUseCalendar: () => void;
  onApply: (confirmNewVenues: boolean) => void;
}

/** Opens and focuses the editor section that owns a review issue's field. */
function focusIssueSection(field: string, reignMode: TourDraft['reign_mode']): void {
  let sectionId = 'tour-record-editor';
  if (field.startsWith('reign')) {
    sectionId = reignMode === 'unfinished' ? 'tour-title-change' : 'tour-reign-editor';
  }
  const section = document.getElementById(sectionId);
  if (sectionId === 'tour-reign-editor')
    section?.querySelector('details')?.setAttribute('open', '');
  if (field.startsWith('record.battles'))
    document.getElementById('tour-battle-details')?.setAttribute('open', '');
  if (field.startsWith('record.stops') || field === 'new_venues')
    document.getElementById('tour-venue-details')?.setAttribute('open', '');
  section?.focus();
}

/** Shows exactly what a tour review would save and asks for explicit approval. */
export default function TourReviewPanel({
  review,
  disabled,
  saving,
  names,
  onUseCalendar,
  onApply,
}: Readonly<Props>): React.JSX.Element {
  const [confirmed, setConfirmed] = useState(false);
  const [newVenuesConfirmed, setNewVenuesConfirmed] = useState(false);
  const newVenues = review.draft.new_venues?.length ?? 0;
  const ledger = {
    before: review.before,
    before_links: review.before_links,
    after: review.draft,
    reign_edits: review.titleReview?.edits ?? [],
  };
  return (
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
            Save includes the reviewed title transfer as unfinished history. Unknown dates remain
            unknown. Exact-date reigns and current league holders will not change.
          </Alert>
        )}
        <IssueList
          ariaLabel="Tour validation errors"
          heading={<Typography color="error">Resolve these issues:</Typography>}
          issues={review.issues.map((issue) => ({
            label: `${issue.field}: ${issue.message}`,
            onSelect: () => focusIssueSection(issue.field, review.draft.reign_mode),
          }))}
        />
        {review.warnings.map((warning) => (
          <Typography key={warning} variant="body2" color="text.secondary">
            {warning}
          </Typography>
        ))}
        <TourCalendar review={review} names={names} />
        {!!review.calendar.length && (
          <Button
            disabled={disabled}
            onClick={() => {
              if (
                window.confirm(
                  'Replace date/slot fields with this proposed calendar? Battle W/L, scores and supplied venues will remain unchanged.',
                )
              )
                onUseCalendar();
            }}
          >
            Use reviewed calendar for dates/slots
          </Button>
        )}
        <HolderProjections
          projections={review.titleReview?.projections ?? []}
          nameOf={(id) => names[id]}
        />
        <JsonDetails
          summary="Exact before/after records and reign edits"
          text={JSON.stringify(ledger, null, 2)}
        />
        <Typography variant="body2">
          Editing a saved tour replaces its reviewed child ledger; its tour id and unchanged
          current-title holder ids remain stable.
        </Typography>
        {newVenues > 0 && (
          <FormControlLabel
            label={`Create these ${newVenues} explicitly reviewed NEW stadium records as part of this save.`}
            control={
              <Checkbox
                checked={newVenuesConfirmed}
                disabled={disabled || !review.canApply}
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
              disabled={disabled || !review.canApply}
              onChange={(_, checked) => setConfirmed(checked)}
            />
          }
        />
        <Button
          variant="contained"
          disabled={
            disabled || !review.canApply || !confirmed || (newVenues > 0 && !newVenuesConfirmed)
          }
          onClick={() => onApply(newVenuesConfirmed)}
        >
          {saving ? 'Saving…' : 'Save exact reviewed tour'}
        </Button>
      </Stack>
    </Paper>
  );
}
