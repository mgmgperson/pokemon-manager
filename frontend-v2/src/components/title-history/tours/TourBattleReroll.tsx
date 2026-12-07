import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import {
  battleId,
  rerollTourBattles,
  type TourBattle,
  type TourDraft,
  type TourRecord,
} from './tourData';
import TourBattleTable from './TourBattleTable';

interface Props {
  draft: TourDraft;
  names: Record<string, string>;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onUse: (draft: TourDraft) => void;
  onEdited?: () => void;
}

interface BattleLocks {
  /** Ids of battles a reroll keeps. */
  locked: string[];
  set: (id: string, value: boolean) => void;
  setAll: (value: boolean) => void;
  /** Drops an explicit choice so the battle falls back to its default lock. */
  forget: (id: string) => void;
  reset: () => void;
}

/** Saved and authored battles start locked; generated ones start unlocked until chosen. */
function useBattleLocks(record: TourRecord): BattleLocks {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const locked = record.battles
    .filter((battle) => overrides[battleId(battle)] ?? battle.source !== 'generated')
    .map(battleId);
  return {
    locked,
    set: (id, value) => setOverrides((previous) => ({ ...previous, [id]: value })),
    setAll: (value) =>
      setOverrides(Object.fromEntries(record.battles.map((battle) => [battleId(battle), value]))),
    forget: (id) =>
      setOverrides((previous) => {
        const next = new Map(Object.entries(previous));
        next.delete(id);
        return Object.fromEntries(next);
      }),
    reset: () => setOverrides({}),
  };
}

function RerollOptions({
  seed,
  scores,
  disabled,
  onSeed,
  onScores,
  available,
  pending,
  onReroll,
}: Readonly<{
  seed: string;
  scores: boolean;
  disabled: boolean;
  onSeed: (seed: string) => void;
  onScores: (scores: boolean) => void;
  /** How many battles a reroll would generate or replace. */
  available: number;
  pending: boolean;
  onReroll: () => void;
}>): React.JSX.Element {
  return (
    <>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
        <TextField
          label="Next battle reroll seed"
          size="small"
          value={seed}
          disabled={disabled}
          onChange={(event) => onSeed(event.target.value)}
        />
        <FormControlLabel
          label="Generate 6v6 scorelines"
          control={
            <Checkbox
              checked={scores}
              disabled={disabled}
              onChange={(_, value) => onScores(value)}
            />
          }
        />
        <Button
          variant="outlined"
          disabled={disabled || !seed.trim() || !available}
          onClick={() => {
            if (
              window.confirm(
                `Generate ${String(available)} unlocked/unknown battle results? Locked rows, totals, dates and venues stay unchanged.`,
              )
            )
              onReroll();
          }}
        >
          {pending ? 'Generating battle results…' : 'Reroll battle results'}
        </Button>
      </Stack>
      {!scores && (
        <Typography variant="body2" color="text.secondary">
          Unlocked rows will get winners only; their 6v6 scores will be unknown.
        </Typography>
      )}
    </>
  );
}

const withBattles = (draft: TourDraft, battles: TourBattle[]): TourDraft => ({
  ...draft,
  record: { ...draft.record, battles },
});

export default function TourBattleReroll({
  draft,
  names,
  disabled,
  onBusy,
  onUse,
  onEdited,
}: Readonly<Props>): React.JSX.Element {
  const [seed, setSeed] = useState<string>(() => crypto.randomUUID());
  const [scores, setScores] = useState(true);
  const [notice, setNotice] = useState('');
  const { record } = draft;
  const locks = useBattleLocks(record);
  const total = record.series.reduce((count, series) => count + series.wins_a + series.wins_b, 0);
  const available = Math.max(0, total - locks.locked.length);
  const reroll = useMutation({
    mutationFn: () => rerollTourBattles(draft, seed, locks.locked, scores),
    onSuccess: (proposal) => {
      onUse(proposal);
      const scorelines = scores ? ' with 6v6 scorelines' : '';
      setNotice(
        `Generated ${String(available)} battle results${scorelines}; kept ${String(locks.locked.length)} locked rows. Review them below; nothing is saved to the database.`,
      );
      setSeed(crypto.randomUUID());
    },
    onSettled: () => onBusy(false),
  });
  const busy = disabled || reroll.isPending;
  function changed(): void {
    setNotice('');
    reroll.reset();
    onEdited?.();
  }
  function edit(index: number, patch: Partial<TourBattle>): void {
    locks.set(battleId(record.battles[index]), true);
    changed();
    const battles = record.battles.map((battle, position) =>
      position === index ? { ...battle, ...patch, source: 'authored' as const } : battle,
    );
    onUse(withBattles(draft, battles));
  }
  function remove(index: number): void {
    locks.forget(battleId(record.battles[index]));
    changed();
    onUse(
      withBattles(
        draft,
        record.battles.filter((_, position) => position !== index),
      ),
    );
  }
  function clearBattles(): void {
    locks.reset();
    changed();
    onUse(withBattles(draft, []));
  }
  return (
    <Stack spacing={2}>
      <Typography variant="body2">
        {record.battles.length}/{total} battle results · {locks.locked.length} locked · {available}{' '}
        to generate or replace. Series totals, dates, venues and reigns stay unchanged.
        Saved/authored rows start locked; unlock only those you want replaced.
      </Typography>
      <RerollOptions
        seed={seed}
        scores={scores}
        disabled={busy}
        onSeed={(value) => {
          setSeed(value);
          changed();
        }}
        onScores={(value) => {
          setScores(value);
          changed();
        }}
        available={available}
        pending={reroll.isPending}
        onReroll={() => {
          setNotice('');
          onBusy(true);
          reroll.mutate();
        }}
      />
      {!available && (
        <Alert severity="info">
          All battle rows are locked. Unlock rows below to replace them; rerolling never overwrites
          a locked result or fills its missing score.
        </Alert>
      )}
      {notice && (
        <Alert severity="success" role="status">
          {notice}
        </Alert>
      )}
      {reroll.error && (
        <Alert severity="error">{titleError(reroll.error)}. The current draft was retained.</Alert>
      )}
      <TourBattleTable
        record={record}
        names={names}
        locked={locks.locked}
        disabled={busy}
        onLock={(id, checked) => {
          locks.set(id, checked);
          changed();
        }}
        onEdit={edit}
        onRemove={remove}
        onLockAll={(value) => {
          locks.setAll(value);
          changed();
        }}
        onClear={clearBattles}
      />
    </Stack>
  );
}
