import { Alert } from '@mui/material';
import { scopeKey, type TitleReview } from '../titleHistoryData';

interface Props {
  projections: TitleReview['projections'];
  nameOf: (id: number) => string | undefined;
}

/** Current title holders before and after a reviewed change. */
export default function HolderProjections({
  projections,
  nameOf,
}: Readonly<Props>): React.JSX.Element {
  const holders = (ids: readonly number[]): string =>
    ids
      .map((id) => {
        const name = nameOf(id);
        return name ? `${name} (#${id})` : `#${id}`;
      })
      .join(', ') || 'Vacant';
  return (
    <>
      {projections.map((projection) => (
        <Alert key={scopeKey(projection)} severity={projection.changed ? 'warning' : 'info'}>
          {scopeKey(projection)} current holders: {holders(projection.before)} →{' '}
          {holders(projection.after)}
        </Alert>
      ))}
    </>
  );
}
