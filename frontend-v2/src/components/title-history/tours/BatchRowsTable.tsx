import { Fragment } from 'react';
import {
  Checkbox,
  IconButton,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import BatchChallengerPicker from './BatchChallengerPicker';
import { MONTHS, rowNote, tourMonths, winnerOf, type BatchRow, type Favour, type Preview } from './batchRows';
import type { BatchChoice } from './tourBatchData';

interface Props {
  rows: BatchRow[];
  regions: { id: number; name: string }[];
  /** Months that can hold a tour that year. */
  months: number[];
  /** Every trainer who could challenge that year. */
  valid: BatchChoice[];
  preview: Preview | null;
  disabled: boolean;
  onChange: (row: BatchRow) => void;
  onRemove: (id: string) => void;
}

const FAVOURS: { value: Favour; label: string }[] = [
  { value: 'even', label: 'Even' },
  { value: 'slight-holder', label: 'Slight → holder' },
  { value: 'slight-challenger', label: 'Slight → challenger' },
  { value: 'clear-holder', label: 'Clear → holder' },
  { value: 'clear-challenger', label: 'Clear → challenger' },
];

function KindPicker({
  row,
  disabled,
  onChange,
}: Readonly<Pick<Props, 'disabled' | 'onChange'> & { row: BatchRow }>) {
  if (row.kind === 'change') {
    return (
      <Typography variant="caption" color="text.secondary" display="block">
        Title change
      </Typography>
    );
  }
  return (
    <TextField
      select
      variant="standard"
      value={row.kind}
      disabled={disabled}
      onChange={(event) => onChange({ ...row, kind: event.target.value as BatchRow['kind'] })}
      slotProps={{
        htmlInput: { 'aria-label': 'Type' },
        input: { disableUnderline: true, sx: { typography: 'caption', color: 'text.secondary' } },
      }}
      sx={{ display: 'block' }}
    >
      <MenuItem value="defence">Earned defence</MenuItem>
      <MenuItem value="accepted">Accepted defence (extra)</MenuItem>
    </TextField>
  );
}

export default function BatchRowsTable({
  rows,
  regions,
  months,
  valid,
  preview,
  disabled,
  onChange,
  onRemove,
}: Readonly<Props>): React.JSX.Element {
  if (!rows.length) {
    return <Typography color="text.secondary">No tours lined up.</Typography>;
  }
  const grand = rows.some((row) => row.scope.region_id === null);
  const columns = grand ? 9 : 8;
  return (
    <TableContainer>
      <Table size="small" aria-label="Batch tours">
        <TableHead>
          <TableRow>
            <TableCell padding="checkbox">Use</TableCell>
            <TableCell>Seat</TableCell>
            <TableCell>Holder</TableCell>
            <TableCell>Challenger</TableCell>
            <TableCell>Winner</TableCell>
            <TableCell>Month</TableCell>
            {grand && <TableCell>Host</TableCell>}
            <TableCell>Favourite</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const note = rowNote(row, preview);
            const name = row.challenger?.name ?? 'new defence';
            return (
              <Fragment key={row.id}>
                <TableRow sx={note ? { '& > td': { borderBottom: 0 } } : undefined}>
                  <TableCell padding="checkbox">
                    <Checkbox
                      checked={row.include}
                      disabled={disabled}
                      onChange={(event) => onChange({ ...row, include: event.target.checked })}
                      slotProps={{ input: { 'aria-label': `Include ${name}` } }}
                    />
                  </TableCell>
                  <TableCell>
                    {row.label}
                    <KindPicker row={row} disabled={disabled} onChange={onChange} />
                  </TableCell>
                  <TableCell>
                    {row.holderOptions.length > 1 || !row.holder ? (
                      <TextField
                        select
                        size="small"
                        value={row.holder?.id ?? ''}
                        disabled={disabled}
                        error={!row.holder}
                        onChange={(event) =>
                          onChange({
                            ...row,
                            holder:
                              row.holderOptions.find((entry) => entry.id === Number(event.target.value)) ??
                              null,
                          })
                        }
                        slotProps={{ htmlInput: { 'aria-label': 'Holder' } }}
                        sx={{ minWidth: 160 }}
                      >
                        {row.holderOptions.map((option) => (
                          <MenuItem key={option.id} value={option.id}>
                            {option.name}
                          </MenuItem>
                        ))}
                      </TextField>
                    ) : (
                      row.holder.name
                    )}
                  </TableCell>
                  <TableCell>
                    {row.kind === 'change' ? (
                      row.challenger?.name
                    ) : (
                      <BatchChallengerPicker
                        value={row.challenger}
                        suggestions={row.suggestions}
                        valid={valid}
                        holder={row.holder}
                        disabled={disabled}
                        onChange={(challenger, reason) => onChange({ ...row, challenger, reason })}
                      />
                    )}
                    {row.reason && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {row.reason}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{winnerOf(row)?.name ?? '—'}</TableCell>
                  <TableCell>
                    <TextField
                      select
                      size="small"
                      value={row.month}
                      disabled={disabled}
                      onChange={(event) => onChange({ ...row, month: Number(event.target.value) })}
                      slotProps={{ htmlInput: { 'aria-label': 'Month' } }}
                    >
                      {tourMonths(months, row.month).map((month) => (
                        <MenuItem key={month} value={month}>
                          {MONTHS[month - 1]}
                        </MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                  {grand && (
                    <TableCell>
                      <TextField
                        select
                        size="small"
                        value={row.hostRegionId ?? ''}
                        disabled={disabled}
                        error={row.hostRegionId === null}
                        onChange={(event) => onChange({ ...row, hostRegionId: Number(event.target.value) })}
                        slotProps={{ htmlInput: { 'aria-label': 'Host region' } }}
                        sx={{ minWidth: 120 }}
                      >
                        {regions.map((region) => (
                          <MenuItem key={region.id} value={region.id}>
                            {region.name}
                          </MenuItem>
                        ))}
                      </TextField>
                    </TableCell>
                  )}
                  <TableCell>
                    <TextField
                      select
                      size="small"
                      value={row.favour}
                      disabled={disabled}
                      onChange={(event) => onChange({ ...row, favour: event.target.value as Favour })}
                      slotProps={{ htmlInput: { 'aria-label': 'Favourite' } }}
                    >
                      {FAVOURS.map((option) => (
                        <MenuItem key={option.value} value={option.value}>
                          {option.label}
                        </MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                  <TableCell>
                    {row.kind !== 'change' && (
                      <IconButton
                        size="small"
                        aria-label={`Remove ${name}`}
                        disabled={disabled}
                        onClick={() => onRemove(row.id)}
                      >
                        ×
                      </IconButton>
                    )}
                  </TableCell>
                </TableRow>
                {note && (
                  <TableRow>
                    <TableCell />
                    <TableCell colSpan={columns - 1} sx={{ pt: 0 }}>
                      <Typography variant="body2" color={note.color}>
                        {note.text}
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
