import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, ButtonGroup, Menu, MenuItem, Snackbar, Typography } from '@mui/material';
import { ArrowDropDown as MoreIcon } from '@mui/icons-material';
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

async function postAdvance(request: { from: string; to: Stop }): Promise<AdvanceResult> {
  return (await axios.post<{ data: AdvanceResult }>(`${API_BASE}/sim/advance`, request)).data.data;
}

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

/** Today's date and the button that plays on, with a menu to skip further. */
export default function ContinueButton(): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const menuAnchor = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const play = useMutation({ mutationFn: postAdvance, onSettled: () => queryClient.invalidateQueries() });
  const { data: game } = useQuery({
    queryKey: ['gameState'],
    queryFn: fetchGameState,
    refetchInterval: play.isPending ? PROGRESS_MS : false,
  });
  if (!game) return null;

  const choose = (to: Stop) => {
    setMenuOpen(false);
    play.mutate({ from: game.current_date, to });
  };
  return (
    <>
      <Typography noWrap sx={{ minWidth: 105, textAlign: 'right' }}>
        {formatHistoryDate(game.current_date)}
      </Typography>
      <ButtonGroup variant="contained" ref={menuAnchor} disabled={play.isPending}>
        <Button onClick={() => choose('next')} sx={{ minWidth: 110 }}>
          {play.isPending ? 'Playing…' : 'Continue'}
        </Button>
        <Button size="small" aria-label="Skip further" aria-haspopup="menu" onClick={() => setMenuOpen(true)}>
          <MoreIcon />
        </Button>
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
