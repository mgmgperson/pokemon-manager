import {
  Button,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { trainerLabel } from '../titleHistoryData';
import type { CalendarDay, TourRecord, TourReview } from './tourData';

interface Props {
  record: TourRecord;
  disabled: boolean;
  names: Record<string, string>;
  onChange: (record: TourRecord) => void;
  children?: React.ReactNode;
}
/** Win counts for each series of the tour's best-of-3 (first to 5 battle wins). */
function SeriesEditor({
  record,
  names,
  disabled,
  onChange,
}: Readonly<Omit<Props, 'children'>>): React.JSX.Element {
  const tour = record.tour;
  const name = (id: number): string => trainerLabel(names, id);
  return (
    <>
      <Typography variant="subtitle1">Series summaries</Typography>
      {record.series.map((series, index) => (
        <Stack key={series.ordinal} direction="row" gap={2} alignItems="center" flexWrap="wrap">
          <Typography>
            Series {series.ordinal} · {series.source}
          </Typography>
          {(['wins_a', 'wins_b'] as const).map((field) => (
            <TextField
              key={field}
              label={`${name(field === 'wins_a' ? tour.trainer_a_id : tour.trainer_b_id)} wins`}
              type="number"
              size="small"
              sx={{ width: 160 }}
              value={series[field]}
              disabled={disabled}
              onChange={(event) =>
                onChange({
                  ...record,
                  series: record.series.map((value, position) =>
                    position === index
                      ? { ...value, [field]: Number(event.target.value), source: 'authored' }
                      : value,
                  ),
                })
              }
            />
          ))}
        </Stack>
      ))}
      <Stack direction="row" gap={1}>
        <Button
          disabled={disabled || record.series.length >= 3}
          onClick={() =>
            onChange({
              ...record,
              series: [
                ...record.series,
                { ordinal: record.series.length + 1, wins_a: 5, wins_b: 0, source: 'authored' },
              ],
            })
          }
        >
          Add series
        </Button>
        <Button
          disabled={disabled || record.series.length < 3}
          onClick={() => {
            if (
              window.confirm(
                'Remove the final series and its battle rows from this draft? Nothing is deleted from the save until review/confirmation.',
              )
            )
              onChange({
                ...record,
                series: record.series.slice(0, -1),
                battles: record.battles.filter(
                  (battle) =>
                    battle.series_ordinal !== record.series[record.series.length - 1].ordinal,
                ),
              });
          }}
        >
          Remove final series
        </Button>
      </Stack>
    </>
  );
}

export default function TourRecordEditor({
  record,
  disabled,
  names,
  onChange,
  children,
}: Readonly<Props>): React.JSX.Element {
  const tour = record.tour;
  const name = (id: number): string => trainerLabel(names, id);
  const meta = (patch: Partial<TourRecord['tour']>): void =>
    onChange({
      ...record,
      tour: { ...tour, ...patch },
      dates_source:
        patch.starts_on !== undefined || patch.ends_on !== undefined
          ? 'authored'
          : record.dates_source,
    });
  return (
    <Stack spacing={2}>
      <Typography variant="h6" component="h3">
        {name(tour.trainer_a_id)} vs. {name(tour.trainer_b_id)}
        {tour.id ? ` · Tour #${tour.id}` : ''}
      </Typography>
      <Typography>
        {name(tour.trainer_a_id)} {record.series.filter((series) => series.wins_a === 5).length}–
        {record.series.filter((series) => series.wins_b === 5).length} {name(tour.trainer_b_id)} ·
        Series: {record.series.map((series) => `${series.wins_a}–${series.wins_b}`).join(', ')}
      </Typography>
      <Typography color="text.secondary">
        Recorded identity: A #{tour.trainer_a_id}, B #{tour.trainer_b_id}. These are proposed
        lightweight results, not a simulated historical roster or battle log.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField
          label="Start date"
          type="date"
          value={tour.starts_on}
          disabled={disabled}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => meta({ starts_on: event.target.value })}
        />
        <TextField
          label="Final date"
          type="date"
          value={tour.ends_on ?? ''}
          disabled={disabled}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => meta({ ends_on: event.target.value || null })}
        />
        <TextField
          select
          label="Fixed tour winner"
          value={tour.winner_id ?? ''}
          disabled={disabled}
          onChange={(event) => meta({ winner_id: Number(event.target.value) })}
        >
          <MenuItem value="">Choose</MenuItem>
          {[tour.trainer_a_id, tour.trainer_b_id].map((id) => (
            <MenuItem key={id} value={id}>
              {name(id)} (#{id})
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <TextField
        label="Nickname"
        value={tour.nickname ?? ''}
        disabled={disabled}
        onChange={(event) => meta({ nickname: event.target.value || null })}
      />
      <TextField
        label="Authored source reference"
        value={tour.source_ref ?? ''}
        disabled={disabled}
        onChange={(event) => meta({ source_ref: event.target.value || null })}
      />
      <TextField
        label="Notes"
        value={tour.notes ?? ''}
        disabled={disabled}
        multiline
        minRows={2}
        onChange={(event) => meta({ notes: event.target.value || null })}
      />
      <SeriesEditor record={record} names={names} disabled={disabled} onChange={onChange} />
      {children}
    </Stack>
  );
}

type TourBattle = TourRecord['battles'][number];

/** One calendar game: who won and the score, or that the result is not known. */
function gameSummary(
  battles: readonly TourBattle[],
  day: CalendarDay,
  ordinal: number,
  names: Record<string, string>,
): string {
  const label = `S${String(day.series_ordinal)} B${String(ordinal)}`;
  const battle = battles.find(
    (entry) => entry.series_ordinal === day.series_ordinal && entry.ordinal === ordinal,
  );
  if (!battle) return `${label}: unknown result`;
  const score =
    battle.score_a === null ? '' : ` (${String(battle.score_a)}–${String(battle.score_b)})`;
  return `${label}: ${trainerLabel(names, battle.winner_id)} wins${score}`;
}

export function TourCalendar({
  review,
  names,
}: Readonly<{
  review: TourReview;
  names: Record<string, string>;
}>): React.JSX.Element {
  return (
    <TableContainer>
      <Table size="small" aria-label="Reviewed tour calendar">
        <TableHead>
          <TableRow>
            <TableCell>Date / day</TableCell>
            <TableCell>Venue</TableCell>
            <TableCell>Series / results</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {review.calendar.map((day) => (
            <TableRow key={day.day}>
              <TableCell>
                {day.date} · Day {day.day}
              </TableCell>
              <TableCell>
                {day.stop_ordinal === null
                  ? 'Break day'
                  : (review.draft.record.stops.find((stop) => stop.ordinal === day.stop_ordinal)
                      ?.venue_name ?? 'Unknown venue — not invented')}
              </TableCell>
              <TableCell>
                {day.games
                  .map((game) => gameSummary(review.draft.record.battles, day, game.ordinal, names))
                  .join(' · ')}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
