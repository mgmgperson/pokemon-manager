import { Link } from 'react-router-dom';
import { Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';
import { reignEnd, reignLength, reignStart, titleName, type TitleReign } from './titleRecordData';

const LINK_STYLE = 'no-underline text-blue-400 hover:text-blue-300';
/** Long Elite Four histories scroll inside the table. */
const MAX_HEIGHT = 480;
/** The header keeps the surrounding panel's colour while rows scroll under it. */
const PLAIN_STICKY_HEADER = {
  background: 'inherit',
  '& table, & thead, & thead tr, & thead th': { background: 'inherit' },
};

interface Props {
  label: string;
  reigns: readonly TitleReign[];
  gameDate: string;
  /** What each row is named after: the title on a trainer's page, the holder on a region's. */
  nameBy: 'title' | 'holder';
}

function ReignName({ reign, nameBy }: Readonly<{ reign: TitleReign; nameBy: Props['nameBy'] }>): React.JSX.Element {
  if (nameBy === 'holder') {
    if (reign.trainer_id === null) return <>{reign.trainer_name}</>;
    return (
      <Link to={`/trainers/${String(reign.trainer_id)}`} className={LINK_STYLE}>
        {reign.trainer_name}
      </Link>
    );
  }
  if (reign.region_id === null) return <>{titleName(reign)}</>;
  return (
    <Link to={`/regions/${String(reign.region_id)}?tab=league`} className={LINK_STYLE}>
      {titleName(reign)}
    </Link>
  );
}

/** Title reigns, newest first, with their length and defences. */
export default function TitleReignTable({ label, reigns, gameDate, nameBy }: Readonly<Props>): React.JSX.Element {
  return (
    <TableContainer sx={{ maxHeight: MAX_HEIGHT, ...PLAIN_STICKY_HEADER }}>
      <Table size="small" stickyHeader aria-label={label}>
        <TableHead>
          <TableRow>
            <TableCell>{nameBy === 'title' ? 'Title' : 'Trainer'}</TableCell>
            <TableCell>From</TableCell>
            <TableCell>To</TableCell>
            <TableCell>Length</TableCell>
            <TableCell align="right">Defences</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {reigns.map((reign) => (
            <TableRow key={`${reign.kind}:${String(reign.region_id)}:${reign.key}`} hover selected={reign.current}>
              <TableCell>
                <ReignName reign={reign} nameBy={nameBy} />
              </TableCell>
              <TableCell>{reignStart(reign)}</TableCell>
              <TableCell>{reignEnd(reign)}</TableCell>
              <TableCell>{reignLength(reign, gameDate) ?? '—'}</TableCell>
              <TableCell align="right">{reign.defences ?? '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
