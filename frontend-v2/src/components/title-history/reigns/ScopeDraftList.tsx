import { Button, Checkbox, Chip, Paper, Stack, Typography } from '@mui/material';
import { scopeLabel, type ScopeDraft } from '../titleHistoryData';

interface Props {
  scopes: readonly ScopeDraft[];
  included: readonly number[];
  selected: number;
  disabled: boolean;
  onInclude: (index: number, included: boolean) => void;
  onSelect: (index: number) => void;
}

/** The browser's scope drafts, each with a review checkbox and an open button. */
export default function ScopeDraftList({
  scopes,
  included,
  selected,
  disabled,
  onInclude,
  onSelect,
}: Readonly<Props>): React.JSX.Element {
  return (
    <Paper sx={{ p: 2 }}>
      <Typography variant="h6" component="h2">
        Scope drafts to review
      </Typography>
      <Stack gap={1} sx={{ mt: 1 }}>
        {scopes.map((entry, index) => (
          <Stack
            key={`${index}:${entry.region_name}`}
            direction="row"
            gap={1}
            alignItems="center"
            flexWrap="wrap"
          >
            <Checkbox
              checked={included.includes(index)}
              disabled={disabled}
              slotProps={{ input: { 'aria-label': `Include ${scopeLabel(entry)} in review` } }}
              onChange={(_, checked) => onInclude(index, checked)}
            />
            <Button
              disabled={disabled}
              variant={selected === index ? 'outlined' : 'text'}
              onClick={() => onSelect(index)}
            >
              {scopeLabel(entry)} ({entry.reigns.length})
            </Button>
            <Chip
              size="small"
              label={
                entry.adopt ? 'Authoritative on save' : 'History only — current holders preserved'
              }
            />
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
