import { useState } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Paper, Typography } from '@mui/material';
import { apiErrorMessage } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import RouteMap from '../title-history/tours/RouteMap';
import { mapPoint } from '../title-history/tours/routePoints';
import TourStopTable from './TourStopTable';
import { fetchTourView, seriesScore, stakes, type TourTrainer, type TourView } from './tourViewData';

/** What the result meant for the title, in one line. */
function outcome({ title, trainers: [holder, challenger], winner_id }: TourView): string {
  if (winner_id === null) return 'Not finished';
  if (!title) return `${winner_id === holder.id ? holder.name : challenger.name} won`;
  return winner_id === holder.id
    ? `${holder.name} defended the title`
    : `${challenger.name} took the title from ${holder.name}`;
}

function TrainerName({ trainer, won }: Readonly<{ trainer: TourTrainer; won: boolean }>): React.JSX.Element {
  return (
    <Link to={`/trainers/${String(trainer.id)}`} className="no-underline">
      <Typography variant="h5" className={won ? '!text-yellow-400' : '!text-white'}>
        {trainer.name}
      </Typography>
    </Link>
  );
}

function TourHeader({ tour }: Readonly<{ tour: TourView }>): React.JSX.Element {
  const [first, second] = tour.trainers;
  const [firstWins, secondWins] = seriesScore(tour.series);
  const dates = [tour.starts_on, ...(tour.ends_on ? [tour.ends_on] : [])].map(formatHistoryDate).join(' – ');
  return (
    <Paper className="p-6 text-center">
      {tour.nickname && (
        <Typography variant="h4" className="!mb-2 text-white">
          {tour.nickname}
        </Typography>
      )}
      <Typography className="text-gray-400">
        {stakes(tour.title?.kind ?? null, tour.title?.region_name ?? null)} · {dates} · in{' '}
        <Link
          to={`/regions/${String(tour.host_region_id)}?tab=league`}
          className="no-underline text-blue-400 hover:text-blue-300"
        >
          {tour.host_region_name}
        </Link>
      </Typography>
      <Box className="flex flex-wrap justify-center items-center gap-6 my-4">
        <TrainerName trainer={first} won={tour.winner_id === first.id} />
        <Typography variant="h3" component="p" className="text-white">
          {firstWins}–{secondWins}
        </Typography>
        <TrainerName trainer={second} won={tour.winner_id === second.id} />
      </Box>
      <Typography className="text-gray-400">{outcome(tour)}</Typography>
    </Paper>
  );
}

function TourRoute({ tour }: Readonly<{ tour: TourView }>): React.JSX.Element {
  const [selected, setSelected] = useState<number | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const points = tour.stops.map((stop) => ({ stop, point: mapPoint(stop.x_coordinate, stop.y_coordinate) }));
  return (
    <Grid container spacing={3} className="mt-6">
      <Grid size={{ xs: 12, lg: 7 }}>
        <Paper className="p-6">
          <Typography variant="h5" className="!mb-4 text-white">
            Route
          </Typography>
          {imageFailed ? (
            <Alert severity="warning">Map image unavailable.</Alert>
          ) : (
            <RouteMap
              regionName={tour.host_region_name}
              points={points}
              selected={selected}
              onSelect={setSelected}
              onImageError={() => setImageFailed(true)}
            />
          )}
        </Paper>
      </Grid>
      <Grid size={{ xs: 12, lg: 5 }}>
        <Paper className="p-6">
          <Typography variant="h5" className="!mb-2 text-white">
            Results
          </Typography>
          <TourStopTable tour={tour} selected={selected} onSelect={setSelected} />
        </Paper>
      </Grid>
    </Grid>
  );
}

/** One tour: the result, its route on the region map, and every battle. */
export default function TourPage(): React.JSX.Element {
  const { id } = useParams<{ id: string }>();
  const { data, error, isPending } = useQuery({
    queryKey: ['tours', 'view', id],
    queryFn: id ? () => fetchTourView(id) : skipToken,
  });
  return (
    <Box className="p-6">
      {isPending && <CircularProgress aria-label="Loading tour" />}
      {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
      {data && (
        <>
          <TourHeader tour={data} />
          <TourRoute key={data.id} tour={data} />
        </>
      )}
    </Box>
  );
}
