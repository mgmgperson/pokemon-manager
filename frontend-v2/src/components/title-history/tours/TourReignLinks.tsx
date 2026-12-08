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
  importTitleFile,
  scopeKey,
  type ReignDraft,
  type ScopeDraft,
  type ScopeKey,
} from '../titleHistoryData';
import FileButton from '../common/FileButton';
import TourHistoryRows from './TourHistoryRows';
import { reignLinkKey, type ReignLink, type TourContext, type TourDraft } from './tourData';

interface Props {
  context: TourContext;
  draft: TourDraft;
  disabled: boolean;
  /** Edits that depend on the current save context are also blocked while stale. */
  stale: boolean;
  rawDirty: boolean;
  onChange: (draft: TourDraft) => void;
  onBusy: (busy: boolean) => void;
  run: (work: () => Promise<void>) => Promise<void>;
  onEditReign: (scope: ScopeKey, reign: ReignDraft) => void;
}

const ROLE_LABELS = {
  acquisition: 'This tour starts the reign',
  ending: 'This tour ends the reign',
} as const;

function AttachedReign({
  scope,
  reign,
  draft,
  disabled,
  rawDirty,
  onChange,
  onEdit,
}: Readonly<{
  scope: ScopeDraft;
  reign: ReignDraft;
  draft: TourDraft;
  disabled: boolean;
  rawDirty: boolean;
  onChange: (draft: TourDraft) => void;
  onEdit: () => void;
}>): React.JSX.Element {
  const toggle = (link: ReignLink, linked: boolean): void => {
    const others = draft.reign_links.filter((entry) => reignLinkKey(entry) !== reignLinkKey(link));
    onChange({ ...draft, reign_links: linked ? [...draft.reign_links, link] : others });
  };
  return (
    <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
      <Typography>
        {scope.region_name} · {scope.kind} · {reign.trainer_name} · {reign.starts_on} →{' '}
        {reign.ends_on ?? 'ongoing'}
      </Typography>
      <Button disabled={disabled || rawDirty} onClick={onEdit}>
        Edit reign dates / identity
      </Button>
      {(['acquisition', 'ending'] as const).map((role) => {
        const link: ReignLink = {
          scope: { kind: scope.kind, region_id: scope.region_id },
          key: reign.key,
          role,
        };
        const linked = draft.reign_links.some(
          (entry) => reignLinkKey(entry) === reignLinkKey(link),
        );
        return (
          <FormControlLabel
            key={role}
            label={ROLE_LABELS[role]}
            control={
              <Checkbox
                checked={linked}
                disabled={disabled}
                onChange={(_, checked) => toggle(link, checked)}
              />
            }
          />
        );
      })}
    </Stack>
  );
}

/** Advanced title-history edits attached to a tour: reign rows and their tour links. */
export default function TourReignLinks({
  context,
  draft,
  disabled,
  stale,
  rawDirty,
  onChange,
  onBusy,
  run,
  onEditReign,
}: Readonly<Props>): React.JSX.Element {
  const removeLink = (link: ReignLink): void =>
    onChange({
      ...draft,
      reign_links: draft.reign_links.filter((entry) => reignLinkKey(entry) !== reignLinkKey(link)),
    });
  return (
    <Paper sx={{ p: 2 }} id="tour-reign-editor" tabIndex={-1}>
      <details open={!!draft.reigns && draft.reign_mode !== 'unfinished'}>
        <summary>Advanced title-history edits (skip for a defense)</summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          <Typography variant="body2">
            For a successful defense, do not select any reigns. These tools are only for explicitly
            recording title changes or correcting historical records; they are not another
            generation step.
          </Typography>
          {draft.reigns && (
            <TextField
              select
              label="History storage"
              value={draft.reign_mode ?? 'finalize'}
              disabled={disabled || rawDirty}
              onChange={(event) =>
                onChange({ ...draft, reign_mode: event.target.value as 'finalize' | 'unfinished' })
              }
            >
              <MenuItem value="unfinished">
                Unfinished tour history — unknown dates allowed
              </MenuItem>
              <MenuItem value="finalize">Finalize exact-date reigns — all dates required</MenuItem>
            </TextField>
          )}
          <TourHistoryRows
            context={context}
            draft={draft}
            disabled={disabled || rawDirty || stale}
            onUse={onChange}
            onBusy={onBusy}
          />
          <FileButton
            label="Attach Reigns draft JSON"
            accept=".json,application/json"
            disabled={disabled}
            onFile={(file) =>
              void run(async () => {
                const imported = await importTitleFile(file);
                onChange({ ...draft, reigns: imported.draft });
              })
            }
          />
          {draft.reigns?.scopes.flatMap((scope) =>
            scope.reigns.map((reign) => (
              <AttachedReign
                key={`${scopeKey(scope)}:${reign.key}`}
                scope={scope}
                reign={reign}
                draft={draft}
                disabled={disabled}
                rawDirty={rawDirty}
                onChange={onChange}
                onEdit={() => onEditReign(scope, reign)}
              />
            )),
          )}
          {draft.reign_links.map((link) => (
            <Stack key={reignLinkKey(link)} direction="row" gap={1} alignItems="center">
              <Typography>{reignLinkKey(link)}</Typography>
              <Button disabled={disabled} onClick={() => removeLink(link)}>
                Remove link
              </Button>
            </Stack>
          ))}
          {draft.reigns && (
            <Button
              disabled={disabled}
              onClick={() => {
                if (
                  window.confirm(
                    'Detach the proposed reign edits and all tour/reign links? Existing saved history changes only after another explicit review/confirmation.',
                  )
                )
                  onChange({ ...draft, reigns: null, reign_links: [], reign_mode: undefined });
              }}
            >
              Detach reign changes and links
            </Button>
          )}
        </Stack>
      </details>
    </Paper>
  );
}
