import { useState } from 'react';
import {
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
  scopeKey,
  scopeLabel,
  type ReignDraft,
  type ScopeDraft,
  type TitleOverview,
} from '../titleHistoryData';
import ReignTable from './ReignTable';

interface Props {
  context: TitleOverview;
  scope: ScopeDraft;
  disabled: boolean;
  stale: boolean;
  onChange: (scope: ScopeDraft) => void;
  onRemoveScope: () => void;
  onEdit: (reign: ReignDraft) => void;
  onReviewRows: (keys: string[]) => void;
}

const newReign = (): ReignDraft => ({
  key: crypto.randomUUID(),
  id: null,
  trainer_id: null,
  trainer_name: '',
  starts_on: '',
  ends_on: null,
  source_ref: null,
  notes: null,
});

const matches = (reign: ReignDraft, search: string): boolean =>
  `${reign.trainer_name} ${reign.source_ref ?? ''} ${reign.starts_on}`
    .toLowerCase()
    .includes(search.toLowerCase());

/** Edits one scope draft: region mapping, adoption, reign rows and row finalization. */
export default function ScopeEditor({
  context,
  scope,
  disabled,
  stale,
  onChange,
  onRemoveScope,
  onEdit,
  onReviewRows,
}: Readonly<Props>): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [finalizing, setFinalizing] = useState<string[]>([]);
  const alreadyAdopted = context.scopes.some(
    (entry) => scopeKey(entry) === scopeKey(scope) && entry.adopted,
  );
  const unmapped = scope.kind !== 'grand_champion' && scope.region_id === null;
  const removeReign = (reign: ReignDraft): void => {
    const saved = reign.id !== null;
    if (
      saved &&
      !window.confirm(
        'Remove this saved reign from the proposed timeline? The deletion will appear in review; nothing is deleted yet.',
      )
    )
      return;
    onChange({ ...scope, reigns: scope.reigns.filter((entry) => entry.key !== reign.key) });
  };
  return (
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
            disabled={disabled}
            onChange={(event) => {
              const region = context.regions.find(
                (entry) => entry.id === Number(event.target.value),
              );
              if (region) onChange({ ...scope, region_id: region.id, region_name: region.name });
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
              disabled={disabled || alreadyAdopted}
              onChange={(_, checked) => onChange({ ...scope, adopt: checked })}
            />
          }
          label="Use this timeline as the authoritative history and reconcile current holders"
        />
        <Typography variant="body2" color="text.secondary">
          Leave unchecked to store history without replacing legacy current titles. An already
          adopted scope stays authoritative. An adopted empty timeline means a deliberate vacancy.
        </Typography>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button disabled={disabled} onClick={() => onEdit(newReign())}>
            Add reign
          </Button>
          <Button color="warning" disabled={disabled} onClick={onRemoveScope}>
            Remove scope draft
          </Button>
          <TextField
            size="small"
            label="Find a draft reign"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Stack>
        <ReignTable
          key={search}
          rows={scope.reigns.filter((reign) => matches(reign, search))}
          finalizing={finalizing}
          disabled={disabled}
          onFinalize={(key, selected) =>
            setFinalizing((previous) =>
              selected ? [...previous, key] : previous.filter((entry) => entry !== key),
            )
          }
          onEdit={onEdit}
          onRemove={removeReign}
        />
        <Typography variant="body2">
          To finalize just a transition, give the affected rows exact dates, select them above, then
          review them merged with the existing canonical timeline. This does not adopt an incomplete
          scope or require dates for unrelated source rows.
        </Typography>
        <Button
          disabled={disabled || stale || !finalizing.length || unmapped}
          onClick={() => onReviewRows(finalizing)}
        >
          Review {finalizing.length} selected row(s) only
        </Button>
      </Stack>
    </Paper>
  );
}
