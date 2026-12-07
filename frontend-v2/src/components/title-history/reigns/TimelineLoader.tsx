import { useState } from 'react';
import { Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import {
  titleLabels,
  type ScopeKey,
  type TitleKind,
  type TitleOverview,
} from '../titleHistoryData';

interface Props {
  context: TitleOverview;
  disabled: boolean;
  stale: boolean;
  onLoad: (scope: ScopeKey) => void;
}

/** Picks a title scope and opens its saved timeline as a draft. */
export default function TimelineLoader({
  context,
  disabled,
  stale,
  onLoad,
}: Readonly<Props>): React.JSX.Element {
  const [kind, setKind] = useState<TitleKind>('champion');
  const [regionId, setRegionId] = useState(context.regions.length ? context.regions[0].id : 0);
  const scope: ScopeKey = { kind, region_id: kind === 'grand_champion' ? null : regionId };
  const current =
    context.scopes.find((entry) => entry.kind === scope.kind && entry.region_id === scope.region_id)
      ?.current ?? [];
  const holders = current.map((trainer) => `${trainer.name} (#${trainer.id})`).join(', ');
  return (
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
            disabled={disabled}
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
            disabled={disabled || kind === 'grand_champion'}
            sx={{ minWidth: 180 }}
            onChange={(event) => setRegionId(Number(event.target.value))}
          >
            {context.regions.map((region) => (
              <MenuItem key={region.id} value={region.id}>
                {region.name}
              </MenuItem>
            ))}
          </TextField>
          <Button disabled={disabled || stale} onClick={() => onLoad(scope)}>
            Load timeline
          </Button>
        </Stack>
        <Typography variant="body2" color="text.secondary">
          Current holders: {holders || 'Vacant'}.
        </Typography>
      </Stack>
    </Paper>
  );
}
