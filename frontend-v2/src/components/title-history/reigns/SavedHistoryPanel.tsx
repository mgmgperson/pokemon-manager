import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Paper, Stack, Typography } from '@mui/material';
import {
  fetchSavedTitleDraft,
  saveUnfinishedTitleDraft,
  titleError,
  type SavedTitleDraft,
  type TitleDraft,
  type TitleImport,
} from '../titleHistoryData';

interface Props {
  saveKey: string;
  draft: TitleDraft;
  unparsed: TitleImport['unparsed'];
  /** The saved version the browser draft was loaded from or last saved as. */
  loadedRevision: number | null;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  onLoad: (saved: SavedTitleDraft) => void;
  onSaved: (saved: SavedTitleDraft) => void;
}

const savedTitleDraftQueryKey = (saveKey: string): string[] => ['title-history-draft', saveKey];

/** Saves or loads the server copy of unfinished, year-level history. */
export default function SavedHistoryPanel({
  saveKey,
  draft,
  unparsed,
  loadedRevision,
  busy,
  run,
  onLoad,
  onSaved,
}: Readonly<Props>): React.JSX.Element {
  const queryClient = useQueryClient();
  const savedDraft = useQuery({
    queryKey: savedTitleDraftQueryKey(saveKey),
    queryFn: fetchSavedTitleDraft,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const save = (): Promise<void> =>
    run(async () => {
      const replacing = loadedRevision === null && savedDraft.data;
      if (
        replacing &&
        !window.confirm(
          'Replace the saved unfinished history with ALL current browser scope drafts? Load or export the saved version first if you need to keep it. Current titles will not change.',
        )
      )
        return;
      const revision = loadedRevision ?? savedDraft.data?.revision ?? 0;
      const saved = await saveUnfinishedTitleDraft({ draft, unparsed, notices: [] }, revision);
      queryClient.setQueryData(savedTitleDraftQueryKey(saveKey), saved);
      onSaved(saved);
    });
  const load = (): void => {
    const saved = savedDraft.data;
    if (!saved) return;
    const replacing = draft.scopes.length > 0;
    if (
      replacing &&
      !window.confirm(
        'Replace the browser draft with saved unfinished history? Export local edits first.',
      )
    )
      return;
    onLoad(saved);
  };
  const savedReigns = savedDraft.data?.history.draft.scopes.reduce(
    (total, entry) => total + entry.reigns.length,
    0,
  );
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1}>
        <Typography variant="h6" component="h2">
          Unfinished history — save years now, finalize dates later
        </Typography>
        <Typography variant="body2">
          Save all scope drafts, including held people/regions, without changing current titles.
          Tour lookup uses this saved version as provisional evidence. Finalization below is a
          separate operation.
        </Typography>
        {savedDraft.isPending && (
          <Typography role="status">Checking saved unfinished history…</Typography>
        )}
        {savedDraft.error && (
          <Alert severity="error">
            {titleError(savedDraft.error)}{' '}
            <Button onClick={() => void savedDraft.refetch()}>Retry loading saved history</Button>
          </Alert>
        )}
        {savedDraft.data && (
          <Typography variant="body2">
            Saved version {savedDraft.data.revision} · {savedReigns} reigns. Loading it will not
            happen automatically.
          </Typography>
        )}
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button
            variant="contained"
            disabled={busy || savedDraft.isPending || !!savedDraft.error || !draft.scopes.length}
            onClick={() => void save()}
          >
            Save unfinished history
          </Button>
          <Button disabled={busy || !savedDraft.data} onClick={load}>
            Load saved unfinished history
          </Button>
          <Button disabled={busy} onClick={() => void savedDraft.refetch()}>
            Refresh saved version
          </Button>
        </Stack>
      </Stack>
    </Paper>
  );
}
