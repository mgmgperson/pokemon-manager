import {
  Button,
  Stack,
  Typography,
  Checkbox,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from '@mui/material';
import { trainerLabel } from '../titleHistoryData';
import { battleId, type TourBattle, type TourRecord } from './tourData';

interface Props {
  record: TourRecord;
  names: Record<string, string>;
  locked: readonly string[];
  disabled: boolean;
  onLock: (id: string, locked: boolean) => void;
  onEdit: (index: number, patch: Partial<TourBattle>) => void;
  onRemove: (index: number) => void;
  onLockAll: (locked: boolean) => void;
  onClear: () => void;
}

function BattleRow({
  battle,
  tour,
  names,
  locked,
  disabled,
  onLock,
  onEdit,
  onRemove,
}: Readonly<{
  battle: TourBattle;
  tour: TourRecord['tour'];
  names: Record<string, string>;
  locked: boolean;
  disabled: boolean;
  onLock: (locked: boolean) => void;
  onEdit: (patch: Partial<TourBattle>) => void;
  onRemove: () => void;
}>): React.JSX.Element {
  const label = `S${String(battle.series_ordinal)} B${String(battle.ordinal)}`;
  return (
    <TableRow>
      <TableCell>
        <Checkbox
          disabled={disabled}
          checked={locked}
          slotProps={{ input: { 'aria-label': `Lock ${label}` } }}
          onChange={(_, checked) => onLock(checked)}
        />
      </TableCell>
      <TableCell>
        {battle.series_ordinal} / {battle.ordinal}
      </TableCell>
      <TableCell>
        {battle.stop_ordinal} / {battle.daily_slot}
      </TableCell>
      <TableCell>
        <TextField
          select
          size="small"
          label={`Winner ${label}`}
          value={battle.winner_id}
          disabled={disabled}
          onChange={(event) => onEdit({ winner_id: Number(event.target.value) })}
        >
          {[tour.trainer_a_id, tour.trainer_b_id].map((id) => (
            <MenuItem key={id} value={id}>
              {trainerLabel(names, id)}
            </MenuItem>
          ))}
        </TextField>
      </TableCell>
      {(['score_a', 'score_b'] as const).map((field) => (
        <TableCell key={field}>
          <TextField
            size="small"
            type="number"
            sx={{ width: 100 }}
            label={`${field === 'score_a' ? 'A' : 'B'} score ${label}`}
            value={battle[field] ?? ''}
            disabled={disabled}
            onChange={(event) =>
              onEdit({ [field]: event.target.value === '' ? null : Number(event.target.value) })
            }
          />
        </TableCell>
      ))}
      <TableCell>{battle.source}</TableCell>
      <TableCell>
        <Button disabled={disabled} onClick={onRemove}>
          Make unknown
        </Button>
      </TableCell>
    </TableRow>
  );
}

/** Individual battle results with their lock, winner and score controls. */
export default function TourBattleTable({
  record,
  names,
  locked,
  disabled,
  onLock,
  onEdit,
  onRemove,
  onLockAll,
  onClear,
}: Readonly<Props>): React.JSX.Element {
  const tour = record.tour;
  return (
    <>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button disabled={disabled || !record.battles.length} onClick={() => onLockAll(true)}>
          Lock all existing battles
        </Button>
        <Button disabled={disabled || !locked.length} onClick={() => onLockAll(false)}>
          Unlock all battles
        </Button>
        <Button
          disabled={disabled || !record.battles.length}
          onClick={() => {
            if (
              window.confirm(
                'Keep the series summaries and venues but remove all known battle rows from this draft?',
              )
            )
              onClear();
          }}
        >
          Keep series summaries only
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Editing a result locks it. Removing an entry makes it unknown, not a generated replacement.
        Blank paired scores mean unknown.
      </Typography>
      <TableContainer>
        <Table size="small" aria-label="Proposed tour battles">
          <TableHead>
            <TableRow>
              <TableCell>Lock</TableCell>
              <TableCell>Series / battle</TableCell>
              <TableCell>Stop / slot</TableCell>
              <TableCell>Winner</TableCell>
              <TableCell>{trainerLabel(names, tour.trainer_a_id)} score</TableCell>
              <TableCell>{trainerLabel(names, tour.trainer_b_id)} score</TableCell>
              <TableCell>Source</TableCell>
              <TableCell>Action</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {record.battles.map((battle, index) => {
              const id = battleId(battle);
              return (
                <BattleRow
                  key={id}
                  battle={battle}
                  tour={tour}
                  names={names}
                  locked={locked.includes(id)}
                  disabled={disabled}
                  onLock={(checked) => onLock(id, checked)}
                  onEdit={(patch) => onEdit(index, patch)}
                  onRemove={() => onRemove(index)}
                />
              );
            })}
            {!record.battles.length && (
              <TableRow>
                <TableCell colSpan={8}>
                  Summary only: no individual battle results have been invented. Generate them above
                  when ready.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}
