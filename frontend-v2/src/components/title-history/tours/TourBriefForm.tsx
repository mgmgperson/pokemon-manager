import { useState } from 'react';
import {
  Autocomplete,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import TrainerPicker from '../TrainerPicker';
import { scopeKey, titleLabels } from '../titleHistoryData';
import type { TourBrief, TourContext } from './tourData';

interface Props {
  brief: TourBrief;
  context: TourContext;
  disabled: boolean;
  names: Record<string, string>;
  onName: (id: number, name: string) => void;
  onChange: (brief: TourBrief) => void;
}
export default function TourBriefForm({
  brief,
  context,
  disabled,
  names,
  onName,
  onChange,
}: Props): React.JSX.Element {
  const [venueId, setVenueId] = useState<number | null>(null);
  const update = (patch: Partial<TourBrief>): void =>
    onChange({
      ...brief,
      ...patch,
      ...('venue_ids' in patch ? { route: undefined, new_venues: undefined } : {}),
      ...('host_region_id' in patch
        ? { route: undefined, new_venues: undefined, venue_ids: [] }
        : {}),
    });
  const choice = (id: number): { id: number; name: string } | null =>
    id ? { id, name: names[id] ?? `Trainer ${id}` } : null;
  const venues = context.venues.filter((venue) => venue.region_id === brief.host_region_id);
  return (
    <Stack spacing={2}>
      <Typography color="text.secondary">
        Generation inputs affect a new proposal only. Existing proposal edits below are never
        silently regenerated.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <Stack flex={1}>
          <TrainerPicker
            label={
              brief.purpose === 'title'
                ? 'Participant A (incumbent by your choice)'
                : 'Participant A'
            }
            value={choice(brief.trainer_a_id)}
            disabled={disabled}
            onChange={(trainer) => {
              if (trainer) onName(trainer.id, trainer.name);
              update({ trainer_a_id: trainer?.id ?? 0 });
            }}
          />
        </Stack>
        <Stack flex={1}>
          <TrainerPicker
            label="Participant B"
            value={choice(brief.trainer_b_id)}
            disabled={disabled}
            onChange={(trainer) => {
              if (trainer) onName(trainer.id, trainer.name);
              update({ trainer_b_id: trainer?.id ?? 0 });
            }}
          />
        </Stack>
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField
          select
          label="Purpose"
          value={brief.purpose}
          disabled={disabled}
          onChange={(event) => {
            const purpose = event.target.value as TourBrief['purpose'];
            update({
              purpose,
              contested_scope:
                purpose === 'title' ? { kind: 'champion', region_id: brief.host_region_id } : null,
              winner_id: purpose === 'title' ? null : brief.trainer_a_id || null,
              parent_stage_event_id: null,
              participant_a_id: null,
              participant_b_id: null,
              round: null,
              group_label: null,
            });
          }}
        >
          <MenuItem value="title">Title challenge</MenuItem>
          <MenuItem value="friendly">Friendly</MenuItem>
          {brief.purpose === 'cup' && <MenuItem value="cup">Linked Cup fixture</MenuItem>}
        </TextField>
        <TextField
          select
          label="Hosting region"
          value={brief.host_region_id}
          disabled={disabled}
          onChange={(event) => update({ host_region_id: Number(event.target.value) })}
        >
          {context.regions.map((region) => (
            <MenuItem key={region.id} value={region.id}>
              {region.name}
            </MenuItem>
          ))}
        </TextField>
        {brief.purpose === 'title' && (
          <TextField
            select
            label="Contested title (separate from host)"
            value={brief.contested_scope ? scopeKey(brief.contested_scope) : ''}
            disabled={disabled}
            onChange={(event) => {
              const scope = context.scopes.find((scope) => scopeKey(scope) === event.target.value);
              if (scope)
                update({ contested_scope: { kind: scope.kind, region_id: scope.region_id } });
            }}
          >
            {context.scopes.map((scope) => (
              <MenuItem key={scopeKey(scope)} value={scopeKey(scope)}>
                {context.regions.find((region) => region.id === scope.region_id)?.name ?? 'Global'}{' '}
                · {titleLabels[scope.kind]}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField
          select
          label="Fixed tour winner"
          value={brief.winner_id ?? ''}
          disabled={disabled}
          onChange={(event) =>
            update({ winner_id: event.target.value === '' ? null : Number(event.target.value) })
          }
        >
          <MenuItem value="">
            {brief.purpose === 'title' ? 'A — incumbent defense (default)' : 'Choose winner'}
          </MenuItem>
          <MenuItem value={brief.trainer_a_id || -1} disabled={!brief.trainer_a_id}>
            Participant A
          </MenuItem>
          <MenuItem value={brief.trainer_b_id || -2} disabled={!brief.trainer_b_id}>
            Participant B
          </MenuItem>
        </TextField>
        <TextField
          select
          label="Relative strength"
          value={brief.relative_strength}
          disabled={disabled}
          onChange={(event) => {
            const strength = event.target.value as TourBrief['relative_strength'];
            update({
              relative_strength: strength,
              favored_trainer_id: strength === 'even' ? null : brief.trainer_a_id || null,
            });
          }}
        >
          {(['even', 'slight', 'clear', 'overwhelming'] as const).map((value) => (
            <MenuItem key={value} value={value}>
              {value}
            </MenuItem>
          ))}
        </TextField>
        {brief.relative_strength !== 'even' && (
          <TextField
            select
            label="Favored participant"
            value={brief.favored_trainer_id ?? ''}
            disabled={disabled}
            onChange={(event) => update({ favored_trainer_id: Number(event.target.value) })}
          >
            <MenuItem value="">Choose</MenuItem>
            <MenuItem value={brief.trainer_a_id || -1}>A</MenuItem>
            <MenuItem value={brief.trainer_b_id || -2}>B</MenuItem>
          </TextField>
        )}
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField
          label="Year"
          type="number"
          value={brief.year}
          disabled={disabled}
          onChange={(event) => update({ year: Number(event.target.value) })}
        />
        <TextField
          label="Month (1–12)"
          type="number"
          value={brief.month}
          disabled={disabled}
          onChange={(event) => update({ month: Number(event.target.value) })}
        />
        <TextField
          label="Exact start override"
          type="date"
          value={brief.starts_on ?? ''}
          disabled={disabled}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => update({ starts_on: event.target.value || null })}
          helperText="Blank fits the whole tour inside the requested month. Explicit dates may cross months."
        />
        <TextField
          label="Seed"
          value={brief.seed}
          disabled={disabled}
          onChange={(event) => update({ seed: event.target.value })}
        />
        <Button disabled={disabled} onClick={() => update({ seed: crypto.randomUUID() })}>
          New seed
        </Button>
      </Stack>
      {[0, 1, 2].map((index) => (
        <Stack key={index} direction="row" gap={2} alignItems="center" flexWrap="wrap">
          <FormControlLabel
            label={`Lock series ${index + 1}`}
            control={
              <Checkbox
                checked={!!brief.locked_series[index]}
                disabled={disabled}
                onChange={(_, checked) => {
                  const locked = [...brief.locked_series];
                  while (locked.length <= index) locked.push(null);
                  locked[index] = checked ? { ordinal: index + 1, wins_a: 5, wins_b: 0 } : null;
                  update({ locked_series: locked });
                }}
              />
            }
          />
          {(['wins_a', 'wins_b'] as const).map((field) => (
            <TextField
              key={field}
              size="small"
              type="number"
              label={field === 'wins_a' ? 'A wins' : 'B wins'}
              value={brief.locked_series[index]?.[field] ?? (field === 'wins_a' ? 5 : 0)}
              disabled={disabled || !brief.locked_series[index]}
              sx={{ width: 120 }}
              onChange={(event) => {
                const locked = [...brief.locked_series];
                locked[index] = { ...locked[index]!, [field]: Number(event.target.value) };
                update({ locked_series: locked });
              }}
            />
          ))}
        </Stack>
      ))}
      <FormControlLabel
        control={
          <Checkbox
            checked={brief.generate_scores}
            disabled={disabled}
            onChange={(_, checked) => update({ generate_scores: checked })}
          />
        }
        label="Generate optional 6v6 scorelines (otherwise unknown)"
      />
      <details>
        <summary>Manual existing-venue fixtures ({brief.venue_ids.length}/15)</summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Optional alternative to the path proposal below. Editing this list replaces the
            generated path inputs. Alola: Sunne first, Moone at stop 15 only. Repeat a venue only by
            adding it explicitly.
          </Typography>
          <Autocomplete
            options={venues}
            value={venues.find((venue) => venue.id === venueId) ?? null}
            disabled={disabled}
            getOptionLabel={(venue) => `${venue.name} · ${venue.city_name}`}
            onChange={(_, venue) => setVenueId(venue?.id ?? null)}
            renderInput={(params) => <TextField {...params} label="Venue to append" />}
          />
          <Stack direction="row" gap={1}>
            <Button
              disabled={disabled || venueId === null || brief.venue_ids.length >= 15}
              onClick={() => update({ venue_ids: [...brief.venue_ids, venueId!] })}
            >
              Append venue
            </Button>
            <Button
              disabled={disabled || !brief.venue_ids.length}
              onClick={() => {
                if (
                  window.confirm(
                    'Clear the supplied venue fixtures? The existing proposal will not be changed.',
                  )
                )
                  update({ venue_ids: [] });
              }}
            >
              Clear fixtures
            </Button>
          </Stack>
          {brief.venue_ids.map((id, index) => (
            <Stack
              key={`${index}:${id}`}
              direction="row"
              gap={1}
              alignItems="center"
              flexWrap="wrap"
            >
              <Typography>
                {index + 1}.{' '}
                {context.venues.find((venue) => venue.id === id)?.name ?? `Unknown venue #${id}`}
              </Typography>
              <Button
                size="small"
                disabled={disabled || index === 0}
                onClick={() => {
                  const ids = [...brief.venue_ids];
                  [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
                  update({ venue_ids: ids });
                }}
              >
                Move up
              </Button>
              <Button
                size="small"
                disabled={disabled}
                onClick={() =>
                  update({ venue_ids: brief.venue_ids.filter((_, position) => position !== index) })
                }
              >
                Remove
              </Button>
            </Stack>
          ))}
        </Stack>
      </details>
    </Stack>
  );
}
