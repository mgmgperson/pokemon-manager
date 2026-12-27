import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  IconButton,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { ChevronLeft as EarlierIcon, ChevronRight as LaterIcon } from '@mui/icons-material';
import { apiErrorMessage } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import { calendarEvents, fetchCalendar, formatDays, type CalendarEvent, type SeasonCalendar } from './calendarData';

const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';

function EventRow({ event }: Readonly<{ event: CalendarEvent }>): React.JSX.Element {
  return (
    <TableRow hover>
      <TableCell sx={{ width: '20%' }}>{formatDays(event)}</TableCell>
      <TableCell sx={{ width: '35%' }}>
        <Link to={event.link} className={LINK_STYLE}>
          {event.name}
        </Link>
        {event.entered && <Chip label="You" size="small" color="primary" sx={{ ml: 1 }} />}
      </TableCell>
      <TableCell sx={{ width: '20%' }}>{event.about}</TableCell>
      <TableCell>
        {event.winner ? (
          <Link to={`/trainers/${String(event.winner.id)}`} className="no-underline text-yellow-400 hover:text-yellow-300">
            {event.winner.name}
          </Link>
        ) : (
          event.progress
        )}
      </TableCell>
    </TableRow>
  );
}

function EventTable({ title, last, events }: Readonly<{ title: string; last: string; events: readonly CalendarEvent[] }>): React.JSX.Element | null {
  if (events.length === 0) return null;
  return (
    <Paper className="p-4 mb-6">
      <Typography variant="h6" className="text-white">
        {title}
      </Typography>
      <TableContainer>
        <Table size="small" aria-label={title}>
          <TableHead>
            <TableRow>
              <TableCell>When</TableCell>
              <TableCell>Event</TableCell>
              <TableCell>Region or title</TableCell>
              <TableCell>{last}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {events.map((event) => (
              <EventRow key={event.key} event={event} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

function Season({ calendar }: Readonly<{ calendar: SeasonCalendar }>): React.JSX.Element {
  const events = calendarEvents(calendar);
  const withStatus = (status: CalendarEvent['status']): CalendarEvent[] => events.filter((event) => event.status === status);
  const underWay = withStatus('ongoing');
  const ahead = withStatus('scheduled');
  const isPast = calendar.season.to < calendar.date;
  return (
    <>
      {calendar.match_today && !isPast && (
        <Alert severity="info" sx={{ mb: 3 }}>
          Your match today: {calendar.match_today}
        </Alert>
      )}
      {!isPast && underWay.length + ahead.length === 0 && (
        <Alert severity="info" sx={{ mb: 3 }}>
          Nothing is planned yet. A season goes on the calendar when it begins, or when a save plays its first day.
        </Alert>
      )}
      <EventTable title="Under way" last="Now" events={underWay} />
      <EventTable title="Coming up" last="Entries" events={ahead} />
      <EventTable title="Finished" last="Winner" events={withStatus('completed').reverse()} />
    </>
  );
}

/** One season, November to October: what is on, what is next and what is over. */
export default function CalendarPage(): React.JSX.Element {
  const [season, setSeason] = useState<number | null>(null);
  const { data, error, isPending } = useQuery({
    queryKey: ['calendar', season],
    queryFn: () => fetchCalendar(season),
    placeholderData: keepPreviousData,
  });
  const ends = data && Number(data.season.to.slice(0, 4));
  return (
    <Box className="p-6">
      {isPending && <CircularProgress aria-label="Loading calendar" />}
      {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
      {data && ends !== undefined && (
        <>
          <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 3 }}>
            <Typography variant="h4" className="text-white">
              Season {ends - 1}–{String(ends).slice(-2)}
            </Typography>
            <IconButton aria-label="Season before" onClick={() => setSeason(ends - 1)}>
              <EarlierIcon />
            </IconButton>
            <IconButton aria-label="Season after" disabled={data.season.to >= data.date} onClick={() => setSeason(ends + 1)}>
              <LaterIcon />
            </IconButton>
            <Typography className="text-gray-400">Today is {formatHistoryDate(data.date)}</Typography>
          </Stack>
          <Season calendar={data} />
        </>
      )}
    </Box>
  );
}
