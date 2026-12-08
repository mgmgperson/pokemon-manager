import { useState } from 'react';
import { Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import TrainerPicker from '../TrainerPicker';
import type { TrainerChoice } from '../titleHistoryData';
import type { ReviewedWinner, TourContext } from './tourData';

interface Props {
  regions: TourContext['regions'];
  /** Region credited for a newly added win. */
  regionId: number;
  winners: ReviewedWinner[];
  confirmed: boolean;
  disabled: boolean;
  onWinners: (winners: ReviewedWinner[]) => void;
  onConfirmed: (confirmed: boolean) => void;
  onEdited?: () => void;
}

/** Extra conference winners the author has checked, used only for this lookup. */
export default function MatchupWinnerContext({
  regions,
  regionId,
  winners,
  confirmed,
  disabled,
  onWinners,
  onConfirmed,
  onEdited,
}: Readonly<Props>): React.JSX.Element {
  const [trainer, setTrainer] = useState<TrainerChoice | null>(null);
  const [wonOn, setWonOn] = useState('');
  const [source, setSource] = useState('');
  const [winPrecision, setWinPrecision] = useState<'month' | 'date'>('month');
  const changeWinners = (next: ReviewedWinner[]): void => {
    onWinners(next);
    onConfirmed(false);
  };
  return (
    <details>
      <summary>Reviewed conference-winner context (not persisted)</summary>
      <Stack spacing={2} sx={{ mt: 2 }}>
        <Typography variant="body2">
          Imported conference winners are read automatically. Add only additional authored winners
          you have checked. A month-only win in the lookup month remains ambiguous; no exact day is
          invented.
        </Typography>
        <TrainerPicker
          label="Existing winner identity"
          value={trainer}
          disabled={disabled}
          onChange={(value) => {
            setTrainer(value);
            onEdited?.();
          }}
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={winPrecision === 'date'}
              disabled={disabled}
              onChange={(_, checked) => {
                setWinPrecision(checked ? 'date' : 'month');
                setWonOn('');
              }}
            />
          }
          label="Exact win day is known"
        />
        <TextField
          type={winPrecision}
          label="Authored win month / date"
          value={wonOn}
          disabled={disabled}
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => {
            setWonOn(event.target.value);
            onEdited?.();
          }}
        />
        <TextField
          label="Source reference"
          value={source}
          disabled={disabled}
          onChange={(event) => {
            setSource(event.target.value);
            onEdited?.();
          }}
        />
        <Button
          disabled={disabled || !trainer || !wonOn || !source.trim()}
          onClick={() => {
            if (!trainer) return;
            changeWinners([
              ...winners,
              {
                trainer_id: trainer.id,
                region_id: regionId,
                won_on: wonOn,
                source_ref: source.trim(),
              },
            ]);
          }}
        >
          Add source winner
        </Button>
        {winners.map((winner, index) => (
          <Stack key={index} direction="row" gap={1}>
            <Typography>
              #{winner.trainer_id} ·{' '}
              {regions.find((region) => region.id === winner.region_id)?.name} · {winner.won_on} ·{' '}
              {winner.source_ref}
            </Typography>
            <Button
              disabled={disabled}
              onClick={() => changeWinners(winners.filter((_, position) => position !== index))}
            >
              Remove
            </Button>
          </Stack>
        ))}
        <FormControlLabel
          label="I reviewed these source winners, identities and dates."
          control={
            <Checkbox
              disabled={disabled}
              checked={confirmed}
              onChange={(_, value) => onConfirmed(value)}
            />
          }
        />
      </Stack>
    </details>
  );
}
