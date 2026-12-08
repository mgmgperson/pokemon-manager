import { useState } from 'react';
import { Button, Checkbox, FormControlLabel, Paper, Stack, Typography } from '@mui/material';
import type { TitleReview } from '../titleHistoryData';
import HolderProjections from '../common/HolderProjections';
import IssueList from '../common/IssueList';
import JsonDetails from '../common/JsonDetails';

type Issue = TitleReview['issues'][number];

interface Props {
  review: TitleReview;
  disabled: boolean;
  saving: boolean;
  nameOf: (id: number) => string | undefined;
  onSelectIssue: (issue: Issue) => void;
  onApply: () => void;
}

/** Shows exactly what a title review would save and asks for explicit approval. */
export default function TitleReviewPanel({
  review,
  disabled,
  saving,
  nameOf,
  onSelectIssue,
  onApply,
}: Readonly<Props>): React.JSX.Element {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Review — nothing saved yet
        </Typography>
        <IssueList
          ariaLabel="Title history validation errors"
          heading={
            <Typography color="error">
              Resolve {review.issues.length} issue(s) before finalizing. Saving unfinished history
              above remains available.
            </Typography>
          }
          collapsedSummary={`Inspect finalization issues (${review.issues.length})`}
          issues={review.issues.map((issue) => ({
            label: `${issue.scope}: ${issue.message}`,
            onSelect: () => onSelectIssue(issue),
          }))}
        />
        {review.notices.map((notice) => (
          <Typography key={notice} variant="body2" color="text.secondary">
            {notice}
          </Typography>
        ))}
        {review.changes.map((change) => (
          <Typography key={change.scope}>
            {change.scope}: +{change.added} new · {change.edited} edited · {change.removed} removed
            {change.adopting ? ' · ADOPTING HISTORY' : ''}
          </Typography>
        ))}
        <HolderProjections projections={review.projections} nameOf={nameOf} />
        <JsonDetails
          summary={`Exact before/after timeline edits (${review.edits.length})`}
          text={JSON.stringify(review.edits, null, 2)}
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={confirmed}
              disabled={disabled || !review.canApply}
              onChange={(_, checked) => setConfirmed(checked)}
            />
          }
          label="I approve these exact timeline edits, removals and current-holder changes."
        />
        <Button
          variant="contained"
          disabled={disabled || !confirmed || !review.canApply}
          onClick={onApply}
        >
          {saving ? 'Saving…' : 'Save exact reviewed changes'}
        </Button>
      </Stack>
    </Paper>
  );
}
