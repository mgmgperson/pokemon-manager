import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, CircularProgress, Stack, Tab, Tabs, Typography } from '@mui/material';
import { fetchTitleOverview, titleError } from './titleHistoryData';
import ReignsWorkspace from './ReignsWorkspace';
import ChampionshipBatch from './championships/ChampionshipBatch';
import TourBatch from './tours/TourBatch';
import TourWorkbench from './tours/TourWorkbench';

export default function TitleHistory(): React.JSX.Element {
  const [view, setView] = useState(0),
    [visitedTours, setVisitedTours] = useState(false),
    [visitedBatches, setVisitedBatches] = useState(false),
    [visitedChampionships, setVisitedChampionships] = useState(false);
  const context = useQuery({
    queryKey: ['title-history'],
    queryFn: fetchTitleOverview,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <Box sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
      <Stack spacing={2}>
        <Typography variant="h4" component="h1">
          Title History
        </Typography>
        <Typography color="text.secondary">
          Import and edit Champion, Elite Four and Grand Champion reigns. Review exact timeline
          edits and current-holder changes before saving.
        </Typography>
        <Tabs
          value={view}
          aria-label="Title history workbench"
          onChange={(_, value: number) => {
            setView(value);
            if (value === 1) setVisitedTours(true);
            if (value === 2) setVisitedBatches(true);
            if (value === 3) setVisitedChampionships(true);
          }}
        >
          <Tab label="Reigns" id="reigns-tab" aria-controls="reigns-panel" />
          <Tab label="Tours" id="tours-tab" aria-controls="tours-panel" />
          <Tab label="Tour batches" id="tour-batches-tab" aria-controls="tour-batches-panel" />
          <Tab label="Championships" id="championships-tab" aria-controls="championships-panel" />
        </Tabs>
        <Box role="tabpanel" id="reigns-panel" aria-labelledby="reigns-tab" hidden={view !== 0}>
          {context.isPending && <CircularProgress aria-label="Loading title history" />}
          {context.error && (
            <Alert
              severity="error"
              action={<Button onClick={() => void context.refetch()}>Retry</Button>}
            >
              {titleError(context.error)}. Select a save first if none is active. Existing local
              drafts are retained.
            </Alert>
          )}
          {context.data && (
            <ReignsWorkspace
              key={context.data.saveKey}
              context={context.data}
              onRefresh={async () => {
                const refreshed = await context.refetch();
                if (refreshed.error || !refreshed.data)
                  throw refreshed.error ?? new Error('Unable to refresh title history');
                return refreshed.data;
              }}
            />
          )}
        </Box>
        {visitedTours && (
          <Box role="tabpanel" id="tours-panel" aria-labelledby="tours-tab" hidden={view !== 1}>
            <TourWorkbench />
          </Box>
        )}
        {visitedBatches && (
          <Box
            role="tabpanel"
            id="tour-batches-panel"
            aria-labelledby="tour-batches-tab"
            hidden={view !== 2}
          >
            <TourBatch />
          </Box>
        )}
        {visitedChampionships && (
          <Box
            role="tabpanel"
            id="championships-panel"
            aria-labelledby="championships-tab"
            hidden={view !== 3}
          >
            <ChampionshipBatch />
          </Box>
        )}
      </Stack>
    </Box>
  );
}
import { useState } from 'react';
