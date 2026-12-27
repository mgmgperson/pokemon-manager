import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@mui/material';
import axios from 'axios';
import { API_BASE, apiErrorMessage } from '../../utils/api';
import { fetchGameState } from '../../utils/gameState';

/** Makes this trainer the one being played. */
export default function PlayAsButton({ trainerId }: { trainerId: number }): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const { data: game } = useQuery({ queryKey: ['gameState'], queryFn: fetchGameState });
  const playAs = useMutation({
    mutationFn: () => axios.put(`${API_BASE}/game_state/active-trainer`, { trainer_id: trainerId }),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  if (!game) return null;
  const playing = game.active_trainer_id === trainerId;
  return (
    <Button
      variant="outlined"
      color={playAs.isError ? 'error' : 'primary'}
      disabled={playing || playAs.isPending}
      title={playAs.isError ? apiErrorMessage(playAs.error) : undefined}
      onClick={() => playAs.mutate()}
    >
      {playing ? 'Playing' : 'Play as'}
    </Button>
  );
}
