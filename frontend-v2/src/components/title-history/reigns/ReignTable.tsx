import { useState } from 'react';
import {
  Button,
  Checkbox,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
} from '@mui/material';
import type { ReignDraft } from '../titleHistoryData';

const PAGE_SIZE = 25;

interface Props {
  rows: readonly ReignDraft[];
  finalizing: readonly string[];
  disabled: boolean;
  onFinalize: (key: string, selected: boolean) => void;
  onEdit: (reign: ReignDraft) => void;
  onRemove: (reign: ReignDraft) => void;
}

function boundary(exact: string, year: number | undefined): string {
  if (exact) return exact;
  return year ? `${year} (year only)` : 'Unknown / source year';
}

/** One page of draft reigns with finalize, edit and remove controls. */
export default function ReignTable({
  rows,
  finalizing,
  disabled,
  onFinalize,
  onEdit,
  onRemove,
}: Readonly<Props>): React.JSX.Element {
  const [page, setPage] = useState(0);
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1));
  return (
    <>
      <TableContainer>
        <Table size="small" aria-label="Draft title reigns">
          <TableHead>
            <TableRow>
              <TableCell>Finalize row</TableCell>
              <TableCell>Trainer</TableCell>
              <TableCell>Start</TableCell>
              <TableCell>End (excluded when exact)</TableCell>
              <TableCell>Source</TableCell>
              <TableCell>Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.slice(visiblePage * PAGE_SIZE, (visiblePage + 1) * PAGE_SIZE).map((reign) => (
              <TableRow key={reign.key}>
                <TableCell>
                  <Checkbox
                    disabled={disabled}
                    checked={finalizing.includes(reign.key)}
                    slotProps={{
                      input: {
                        'aria-label': `Finalize ${reign.trainer_name || 'unresolved reign'}`,
                      },
                    }}
                    onChange={(_, checked) => onFinalize(reign.key, checked)}
                  />
                </TableCell>
                <TableCell>
                  {reign.trainer_name || 'Unresolved trainer'}{' '}
                  {reign.trainer_id === null ? '— held' : `(#${reign.trainer_id})`}
                </TableCell>
                <TableCell>{boundary(reign.starts_on, reign.starts_year)}</TableCell>
                <TableCell>
                  {reign.ends_on === null ? 'Ongoing' : boundary(reign.ends_on, reign.ends_year)}
                </TableCell>
                <TableCell sx={{ maxWidth: 280, overflowWrap: 'anywhere' }}>
                  {reign.source_ref ?? 'Manual entry'}
                </TableCell>
                <TableCell>
                  <Button disabled={disabled} onClick={() => onEdit(reign)}>
                    Edit
                  </Button>
                  <Button color="warning" disabled={disabled} onClick={() => onRemove(reign)}>
                    Remove
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={6}>
                  No matching draft reigns. Add a reign, or keep an empty timeline to represent a
                  vacancy.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination
        component="div"
        count={rows.length}
        page={visiblePage}
        rowsPerPage={PAGE_SIZE}
        rowsPerPageOptions={[PAGE_SIZE]}
        onPageChange={(_, next) => setPage(next)}
      />
    </>
  );
}
