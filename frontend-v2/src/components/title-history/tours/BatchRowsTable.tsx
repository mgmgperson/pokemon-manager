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
import { MONTHS, rowProblem, tourMonths, winnerOf, type BatchRow, type Favour } from './batchRows';
import type { BatchChoice, BatchFailure, BatchProposalTour } from './tourBatchData';

interface Props {
  year: number;
  rows: BatchRow[];
  regions: { id: number; name: string }[];
  /** Every trainer who could challenge that year. */
  valid: BatchChoice[];
  preview: { tours: BatchProposalTour[]; failed: BatchFailure[]; indexes: string[] } | null;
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

function previewText(row: BatchRow, preview: Props['preview']): string {
  if (!preview) return '';
  const index = preview.indexes.indexOf(row.id);
  if (index < 0) return '';
  const failed = preview.failed.find((entry) => entry.index === index);
  if (failed) return `Failed: ${failed.reason}`;
  const tour = preview.tours.find((entry) => entry.index === index);
  if (!tour) return '';
  const notes = tour.notes.length ? ` · ${tour.notes.join('; ')}` : '';
  return `${tour.starts_on} → ${tour.ends_on ?? '?'} · ${tour.host} · ${tour.series} · ${tour.winner} wins${notes}`;
}

function KindPicker({
  row,
  disabled,
  onChange,
}: Readonly<Pick<Props, 'disabled' | 'onChange'> & { row: BatchRow }>) {
  if (row.kind === 'guaranteed') {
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
  year,
  rows,
  regions,
  valid,
  preview,
  disabled,
  onChange,
  onRemove,
}: Readonly<Props>): React.JSX.Element {
  if (!rows.length) {
    return <Typography color="text.secondary">No tours lined up for this year yet.</Typography>;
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
            const problem = row.include ? rowProblem(row) : null;
            const note = problem ?? previewText(row, preview);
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
                    {row.kind === 'guaranteed' ? (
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
                      {tourMonths(year).map((month) => (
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
                    {row.kind !== 'guaranteed' && (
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
                      <Typography variant="body2" color={problem ? 'error' : 'text.secondary'}>
                        {note}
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
