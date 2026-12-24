import { useQuery } from '@tanstack/react-query';
import { Alert, CircularProgress, Paper, Typography } from '@mui/material';
import { apiErrorMessage } from '../../utils/api';
import TitleReignTable from './TitleReignTable';
import TrainerTourTable from './TrainerTourTable';
import { fetchTrainerTitleRecord, type TrainerTitleRecord as TitleRecord } from './titleRecordData';

function RecordTables({ record }: Readonly<{ record: TitleRecord }>): React.JSX.Element {
  const { gameDate, wins, losses, reigns, tours } = record;
  if (!reigns.length && !tours.length) {
    return <Typography className="!text-gray-400">No titles held or tours played.</Typography>;
  }
  return (
    <>
      <Typography variant="h6" className="!text-white !mb-2">
        Titles held
      </Typography>
      {reigns.length ? (
        <TitleReignTable label="Titles held" reigns={reigns} gameDate={gameDate} nameBy="title" />
      ) : (
        <Typography className="!text-gray-400">Never held a title.</Typography>
      )}
      <Typography variant="h6" className="!text-white !mt-6 !mb-2">
        Tour record: {wins}–{losses}
      </Typography>
      {tours.length ? (
        <TrainerTourTable tours={tours} />
      ) : (
        <Typography className="!text-gray-400">No tours played.</Typography>
      )}
    </>
  );
}

/** Past and current titles, tour record and tours of one trainer, active or retired. */
export default function TrainerTitleRecord({ trainerId }: Readonly<{ trainerId: string }>): React.JSX.Element {
  const { data, error, isPending } = useQuery({
    queryKey: ['title-record', 'trainer', trainerId],
    queryFn: () => fetchTrainerTitleRecord(trainerId),
  });
  return (
    <Paper className="!p-6 !mt-4 !bg-gray-800">
      <Typography variant="h5" className="!text-white !mb-4">
        Titles and tours
      </Typography>
      {isPending && <CircularProgress aria-label="Loading titles and tours" />}
      {error && <Alert severity="error">{apiErrorMessage(error)}</Alert>}
      {data && <RecordTables key={trainerId} record={data} />}
    </Paper>
  );
}
