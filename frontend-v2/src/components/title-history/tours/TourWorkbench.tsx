import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { titleError } from '../titleHistoryData';
import { fetchTourContext } from './tourData';
import SavedTourList from './SavedTourList';
import TourWorkspace from './TourWorkspace';

export default function TourWorkbench(): React.JSX.Element {
  const [id, setId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const context = useQuery({
    queryKey: ['tours', 'context', id],
    queryFn: () => fetchTourContext(id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  function open(next: number | null): void {
    if (next === id) return;
    if (
      dirty &&
      !window.confirm(
        'Switch tours? Generated proposals are retained locally, but unsent generation inputs are not. Export JSON to keep a portable draft.',
      )
    )
      return;
    setDirty(false);
    setId(next);
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Tour results & calendar
      </Typography>
      <SavedTourList regions={context.data?.regions ?? []} onOpen={open} />
      {context.isPending && <CircularProgress aria-label="Loading tour context" />}
      {context.error && (
        <Alert
          severity="error"
          action={<Button onClick={() => void context.refetch()}>Retry</Button>}
        >
          {titleError(context.error)}. Select a save first if needed.
        </Alert>
      )}
      {context.data && !context.error && (
        <TourWorkspace
          key={`${context.data.saveKey}:${id ?? 'new'}`}
          context={context.data}
          onDirty={setDirty}
          onOpen={open}
          onRefresh={async () => {
            const refreshed = await context.refetch();
            if (refreshed.error || !refreshed.data)
              throw refreshed.error ?? new Error('Cannot refresh tour context');
            return refreshed.data;
          }}
        />
      )}
    </Stack>
  );
}
