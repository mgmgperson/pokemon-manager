import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Stack, Typography } from '@mui/material';
import { titleError } from '../titleHistoryData';
import BatchRowsTable from './BatchRowsTable';
import { changeRow, MONTHS, needsLook, newRow, type BatchRow, type Preview, type RowGroup } from './batchRows';
import { fetchBatchOutline } from './tourBatchData';

interface Props {
  group: RowGroup;
  name: string;
  regions: { id: number; name: string }[];
  preview: Preview | null;
  disabled: boolean;
  onRows: (update: (rows: BatchRow[]) => BatchRow[]) => void;
}

function headline(row: BatchRow): string {
  const holder = row.holder?.name ?? '?';
  const challenger = row.challenger?.name ?? '?';
  const seat = row.scope.kind === 'champion' ? ' (Champion)' : '';
  const month = MONTHS[row.month - 1];
  if (row.kind !== 'change') return `${month} ${holder} v ${challenger}${seat}`;
  const won = row.holder ? `beats ${holder}` : 'takes the empty seat';
  return `${month} ${challenger} ${won}${seat}`;
}

/** One region's tours in one year: a line per tour, opening into the editable table. */
export default function BatchGroup({
  group,
  name,
  regions,
  preview,
  disabled,
  onRows,
}: Readonly<Props>): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const outline = useQuery({
    queryKey: ['tours', 'batch-outline', group.year, group.regionId],
    queryFn: () => fetchBatchOutline(group.year, group.regionId),
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const saved = group.saved ? ` · ${String(group.saved)} already saved` : '';
  return (
    <Accordion expanded={open} onChange={(_, expanded) => setOpen(expanded)} slotProps={{ transition: { unmountOnExit: true } }}>
      <AccordionSummary aria-label={`${name} ${String(group.year)}`}>
        <Stack direction="row" gap={2} width="100%">
          <Typography sx={{ minWidth: 90 }}>{name}</Typography>
          <Box>
            {!open &&
              group.rows.map((row) => (
                <Typography
                  key={row.id}
                  variant="body2"
                  color={needsLook(row, preview) ? 'warning.main' : 'text.secondary'}
                  sx={{ textDecoration: row.include ? undefined : 'line-through' }}
                >
                  {headline(row)}
                </Typography>
              ))}
            <Typography variant="caption" color="text.secondary">
              {String(group.rows.filter((row) => row.include).length)} tours{saved}
              {group.passed.length > 0 && ` · waiting until next year: ${group.passed.join(', ')}`}
            </Typography>
          </Box>
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        {outline.error && <Alert severity="error">{titleError(outline.error)}</Alert>}
        {outline.data && outline.data.saved.length > 0 && (
          <Typography variant="body2" color="text.secondary">
            Already saved:{' '}
            {outline.data.saved
              .map((tour) => `${tour.starts_on} ${tour.label} ${tour.holder} vs ${tour.challenger} (${tour.winner})`)
              .join('; ')}
          </Typography>
        )}
        <BatchRowsTable
          rows={group.rows}
          regions={regions}
          months={group.months}
          valid={outline.data?.valid ?? []}
          preview={preview}
          disabled={disabled}
          onChange={(next) => onRows((rows) => changeRow(rows, next))}
          onRemove={(id) => onRows((rows) => rows.filter((row) => row.id !== id))}
        />
        {outline.data?.seats.map((seat) => (
          <Button
            key={seat.label}
            size="small"
            disabled={disabled || !seat.holders.length}
            onClick={() => onRows((rows) => [...rows, newRow(seat, group.year)])}
          >
            + {seat.label} defence
          </Button>
        ))}
      </AccordionDetails>
    </Accordion>
  );
}
