import { useQuery } from '@tanstack/react-query';
import { Alert, CircularProgress, Paper, Typography } from '@mui/material';
import { apiErrorMessage } from '../../utils/api';
import TitleReignTable from './TitleReignTable';
import { fetchRegionTitleRecord } from './titleRecordData';

const SECTIONS = [
  { kind: 'champion', heading: 'Champion history' },
  { kind: 'elite_four', heading: 'Elite Four history' },
] as const;

/** Every Champion and Elite Four member a region has had. */
export default function RegionTitleRecord({ regionId }: Readonly<{ regionId: number }>): React.JSX.Element {
  const { data, error, isPending } = useQuery({
    queryKey: ['title-record', 'region', regionId],
    queryFn: () => fetchRegionTitleRecord(regionId),
  });
  if (isPending) return <CircularProgress aria-label="Loading title history" />;
  if (error) return <Alert severity="error">{apiErrorMessage(error)}</Alert>;
  return (
    <>
      {SECTIONS.map(({ kind, heading }) => {
        const reigns = data.reigns.filter((reign) => reign.kind === kind);
        return (
          <Paper key={kind} className="p-6 mt-8">
            <Typography variant="h5" className="!mb-4 text-white">
              {heading}
            </Typography>
            {reigns.length ? (
              <TitleReignTable label={heading} reigns={reigns} gameDate={data.gameDate} nameBy="holder" />
            ) : (
              <Typography className="text-gray-400">No reigns recorded.</Typography>
            )}
          </Paper>
        );
      })}
    </>
  );
}
