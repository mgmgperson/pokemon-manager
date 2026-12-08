import { useState } from 'react';
import {
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Button,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { ReignDraft } from './titleHistoryData';
import TrainerPicker from './TrainerPicker';

interface Props {
  reign: ReignDraft;
  issues: { field: string; message: string }[];
  onClose: () => void;
  onSave: (reign: ReignDraft) => void;
}

export default function ReignEditor({
  reign,
  issues,
  onClose,
  onSave,
}: Readonly<Props>): React.JSX.Element {
  const [edited, setEdited] = useState(reign);
  const selected =
    edited.trainer_id === null ? null : { id: edited.trainer_id, name: edited.trainer_name };
  const issueFor = (field: string): string | undefined =>
    issues.find((issue) => issue.field === field)?.message;
  const close = (): void => {
    if (
      JSON.stringify(edited) !== JSON.stringify(reign) &&
      !window.confirm('Discard changes in this row editor? The previous draft row will remain.')
    )
      return;
    onClose();
  };
  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="reign-editor-title">
      <DialogTitle id="reign-editor-title">Edit draft reign</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography color="text.secondary">
            Years and unresolved identities can be saved as unfinished history. Exact dates are only
            needed to finalize the affected reigns.
          </Typography>
          <TrainerPicker
            value={selected}
            initialSearch={reign.trainer_name}
            label="Trainer (active or inactive)"
            error={edited.trainer_id === reign.trainer_id ? issueFor('trainer_id') : undefined}
            onChange={(trainer) =>
              setEdited({
                ...edited,
                trainer_id: trainer?.id ?? null,
                trainer_name: trainer?.name ?? reign.trainer_name,
              })
            }
          />
          <TextField
            label="Source start year"
            type="number"
            value={edited.starts_year ?? ''}
            onChange={(event) =>
              setEdited({
                ...edited,
                starts_year: event.target.value ? Number(event.target.value) : undefined,
              })
            }
            helperText="Keep the source year without choosing an exact day."
          />
          {edited.ends_on !== null && (
            <TextField
              label="Source end year"
              type="number"
              value={edited.ends_year ?? ''}
              onChange={(event) =>
                setEdited({
                  ...edited,
                  ends_year: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            />
          )}
          <TextField
            label="Exact start date"
            type="date"
            value={edited.starts_on}
            error={edited.starts_on === reign.starts_on && !!issueFor('starts_on')}
            helperText={edited.starts_on === reign.starts_on ? issueFor('starts_on') : undefined}
            onChange={(event) => setEdited({ ...edited, starts_on: event.target.value })}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={edited.ends_on === null}
                onChange={(_, checked) => setEdited({ ...edited, ends_on: checked ? null : '' })}
              />
            }
            label="Still ongoing (not merely an unknown end date)"
          />
          {edited.ends_on !== null && (
            <TextField
              label="Exact end date (excluded)"
              type="date"
              value={edited.ends_on}
              onChange={(event) => setEdited({ ...edited, ends_on: event.target.value })}
              error={edited.ends_on === reign.ends_on && !!issueFor('ends_on')}
              slotProps={{ inputLabel: { shrink: true } }}
              helperText={
                (edited.ends_on === reign.ends_on ? issueFor('ends_on') : undefined) ??
                'A successor can begin on this date without overlapping.'
              }
            />
          )}
          <TextField
            label="Source reference"
            value={edited.source_ref ?? ''}
            multiline
            maxRows={4}
            onChange={(event) => setEdited({ ...edited, source_ref: event.target.value || null })}
          />
          <TextField
            label="Notes / appointment or promotion context"
            value={edited.notes ?? ''}
            multiline
            minRows={2}
            onChange={(event) => setEdited({ ...edited, notes: event.target.value || null })}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button variant="contained" onClick={() => onSave(edited)}>
          Update local draft
        </Button>
      </DialogActions>
    </Dialog>
  );
}
