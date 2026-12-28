import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, ButtonGroup, Menu, MenuItem, Snackbar, Typography } from '@mui/material';
import { ArrowDropDown as MoreIcon, Stop as StopIcon } from '@mui/icons-material';
import axios from 'axios';
import { API_BASE, apiErrorMessage } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';
import { fetchGameState } from '../../utils/gameState';

/** How often the date is read while days are being played. */
const PROGRESS_MS = 1000;
const NOTICE_MS = 10_000;

const SKIPS = [
  { to: 'day', label: 'A day' },
  { to: 'week', label: 'A week' },
  { to: 'month', label: 'To the end of the month' },
  { to: 'championship', label: 'To the next championship' },
  { to: 'season', label: 'To the end of the season' },
] as const;

type Stop = 'next' | (typeof SKIPS)[number]['to'];

interface AdvanceResult {
  date: string;
  matches: number;
  match_today: string | null;
  message_id: number | null;
}

async function postAdvance({ save, ...request }: { save: string; from: string; to: Stop }): Promise<AdvanceResult> {
  return (await axios.post<{ data: AdvanceResult }>(`${API_BASE}/sim/advance`, request, { params: { save } })).data.data;
}

const postStop = (save: string): Promise<unknown> => axios.post(`${API_BASE}/sim/stop`, null, { params: { save } });

function Outcome({ result, onClose }: Readonly<{ result: AdvanceResult; onClose: () => void }>): React.JSX.Element {
  const navigate = useNavigate();
  const { message_id: messageId, match_today: match } = result;
  return (
    <Alert
      severity="success"
      variant="filled"
      onClose={onClose}
      action={
        messageId === null ? undefined : (
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              void navigate(`/inbox?message=${String(messageId)}`);
              onClose();
            }}
          >
            Read the summary
          </Button>
        )
      }
    >
      It is {formatHistoryDate(result.date)}.{match ? ` Your match today: ${match}.` : ''}
      {messageId === null && !match ? ' Nothing to report.' : ''}
    </Alert>
  );
}

/** The open save, its date and the button that plays on, with a menu to skip further. */
export default function ContinueButton(): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const menuAnchor = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const play = useMutation({ mutationFn: postAdvance });
  const { reset: forgetStop, ...stop } = useMutation({ mutationFn: postStop });
  const { data: game } = useQuery({
    queryKey: ['gameState'],
    queryFn: fetchGameState,
    refetchInterval: ({ state }) => (play.isPending || state.data?.playing ? PROGRESS_MS : false),
  });
  // Also true for days another tab started, or this one before it was reloaded.
  const playing = play.isPending || (game?.playing ?? false);
  useEffect(() => {
    if (!playing) return;
    return () => {
      forgetStop();
      void queryClient.invalidateQueries();
    };
  }, [playing, queryClient, forgetStop]);
  if (!game) return null;

  const choose = (to: Stop) => {
    setMenuOpen(false);
    play.mutate({ save: game.save.code, from: game.current_date, to });
  };
  const stopping = playing && (stop.isPending || stop.isSuccess);
  return (
    <>
      <Box sx={{ minWidth: 105, maxWidth: 220, textAlign: 'right' }}>
        <Typography noWrap>{formatHistoryDate(game.current_date)}</Typography>
        <Typography noWrap variant="caption" component="div" title={game.save.name ?? undefined}>
          {game.save.name}
        </Typography>
      </Box>
      <ButtonGroup variant="contained" ref={menuAnchor}>
        <Button disabled={playing} onClick={() => choose('next')} sx={{ minWidth: 110 }}>
          {stopping && 'Stopping…'}
          {playing && !stopping && 'Playing…'}
          {!playing && 'Continue'}
        </Button>
        {playing ? (
          <Button size="small" color="error" aria-label="Stop after this day" title="Stop after this day" disabled={stopping} onClick={() => stop.mutate(game.save.code)}>
            <StopIcon />
          </Button>
        ) : (
          <Button size="small" aria-label="Skip further" aria-haspopup="menu" onClick={() => setMenuOpen(true)}>
            <MoreIcon />
          </Button>
        )}
      </ButtonGroup>
      <Menu anchorEl={menuAnchor.current} open={menuOpen} onClose={() => setMenuOpen(false)}>
        {SKIPS.map(({ to, label }) => (
          <MenuItem key={to} onClick={() => choose(to)}>
            {label}
          </MenuItem>
        ))}
      </Menu>
      <Snackbar
        open={play.isSuccess || play.isError}
        autoHideDuration={play.isSuccess ? NOTICE_MS : null}
        onClose={(_, reason) => {
          if (reason === 'timeout') play.reset();
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        sx={{ mt: 7 }}
      >
        {/* The snackbar needs a plain element to animate. */}
        <div>
          {play.data && <Outcome result={play.data} onClose={play.reset} />}
          {play.error && (
            <Alert severity="error" variant="filled" onClose={play.reset}>
              {apiErrorMessage(play.error)}
            </Alert>
          )}
        </div>
      </Snackbar>
    </>
  );
}
