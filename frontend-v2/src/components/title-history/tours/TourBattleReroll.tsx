import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { titleError } from '../titleHistoryData';
import { rerollTourBattles, type TourDraft } from './tourData';

interface Props {
  draft: TourDraft;
  names: Record<string, string>;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onUse: (draft: TourDraft) => void;
  onEdited?: () => void;
}
export default function TourBattleReroll({
  draft,
  names,
  disabled,
  onBusy,
  onUse,
  onEdited,
}: Props): React.JSX.Element {
  const key = (series: number, ordinal: number): string => `${series}:${ordinal}`;
  const [lockOverrides, setLockOverrides] = useState<Record<string, boolean>>({});
  const [seed, setSeed] = useState<string>(() => crypto.randomUUID()),
    [scores, setScores] = useState(true),
    [notice, setNotice] = useState('');
  const { record } = draft,
    tour = record.tour;
  const locked = record.battles
    .filter(
      (battle) =>
        lockOverrides[key(battle.series_ordinal, battle.ordinal)] ?? battle.source !== 'generated',
    )
    .map((battle) => key(battle.series_ordinal, battle.ordinal));
  const total = record.series.reduce((count, series) => count + series.wins_a + series.wins_b, 0);
  const available = Math.max(0, total - locked.length);
  const name = (id: number): string => names[id] ?? `#${id}`;
  const reroll = useMutation({
    mutationFn: () => rerollTourBattles(draft, seed, locked, scores),
    onSuccess: (proposal) => {
      onUse(proposal);
      setNotice(
        `Generated ${available} battle results${scores ? ' with 6v6 scorelines' : ''}; kept ${locked.length} locked rows. Review them below; nothing is saved to the database.`,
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
  function edit(index: number, patch: Partial<TourDraft['record']['battles'][number]>): void {
    const battle = record.battles[index];
    setLockOverrides((previous) => ({
      ...previous,
      [key(battle.series_ordinal, battle.ordinal)]: true,
    }));
    changed();
    onUse({
      ...draft,
      record: {
        ...record,
        battles: record.battles.map((battle, position) =>
          position === index ? { ...battle, ...patch, source: 'authored' } : battle,
        ),
      },
    });
  }
  return (
    <Stack spacing={2}>
      <Typography variant="body2">
        {record.battles.length}/{total} battle results · {locked.length} locked · {available} to
        generate or replace. Series totals, dates, venues and reigns stay unchanged. Saved/authored
        rows start locked; unlock only those you want replaced.
      </Typography>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
        <TextField
          label="Next battle reroll seed"
          size="small"
          value={seed}
          disabled={busy}
          onChange={(event) => {
            setSeed(event.target.value);
            changed();
          }}
        />
        <FormControlLabel
          label="Generate 6v6 scorelines"
          control={
            <Checkbox
              checked={scores}
              disabled={busy}
              onChange={(_, value) => {
                setScores(value);
                changed();
              }}
            />
          }
        />
        <Button
          variant="outlined"
          disabled={busy || !seed.trim() || !available}
          onClick={() => {
            if (
              !window.confirm(
                `Generate ${available} unlocked/unknown battle results? Locked rows, totals, dates and venues stay unchanged.`,
              )
            )
              return;
            setNotice('');
            onBusy(true);
            reroll.mutate();
          }}
        >
          {reroll.isPending ? 'Generating battle results…' : 'Reroll battle results'}
        </Button>
      </Stack>
      {!available && (
        <Alert severity="info">
          All battle rows are locked. Unlock rows below to replace them; rerolling never overwrites
          a locked result or fills its missing score.
        </Alert>
      )}
      {!scores && (
        <Typography variant="body2" color="text.secondary">
          Unlocked rows will get winners only; their 6v6 scores will be unknown.
        </Typography>
      )}
      {notice && (
        <Alert severity="success" role="status">
          {notice}
        </Alert>
      )}
      {reroll.error && (
        <Alert severity="error">{titleError(reroll.error)}. The current draft was retained.</Alert>
      )}
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button
          disabled={busy || !record.battles.length}
          onClick={() => {
            setLockOverrides(
              Object.fromEntries(
                record.battles.map((battle) => [key(battle.series_ordinal, battle.ordinal), true]),
              ),
            );
            changed();
          }}
        >
          Lock all existing battles
        </Button>
        <Button
          disabled={busy || !locked.length}
          onClick={() => {
            setLockOverrides(
              Object.fromEntries(
                record.battles.map((battle) => [key(battle.series_ordinal, battle.ordinal), false]),
              ),
            );
            changed();
          }}
        >
          Unlock all battles
        </Button>
        <Button
          disabled={busy || !record.battles.length}
          onClick={() => {
            if (
              window.confirm(
                'Keep the series summaries and venues but remove all known battle rows from this draft?',
              )
            ) {
              setLockOverrides({});
              changed();
              onUse({ ...draft, record: { ...record, battles: [] } });
            }
          }}
        >
          Keep series summaries only
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Editing a result locks it. Removing an entry makes it unknown, not a generated replacement.
        Blank paired scores mean unknown.
      </Typography>
      <TableContainer>
        <Table size="small" aria-label="Proposed tour battles">
          <TableHead>
            <TableRow>
              <TableCell>Lock</TableCell>
              <TableCell>Series / battle</TableCell>
              <TableCell>Stop / slot</TableCell>
              <TableCell>Winner</TableCell>
              <TableCell>{name(tour.trainer_a_id)} score</TableCell>
              <TableCell>{name(tour.trainer_b_id)} score</TableCell>
              <TableCell>Source</TableCell>
              <TableCell>Action</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {record.battles.map((battle, index) => {
              const id = key(battle.series_ordinal, battle.ordinal);
              return (
                <TableRow key={id}>
                  <TableCell>
                    <Checkbox
                      disabled={busy}
                      checked={locked.includes(id)}
                      slotProps={{
                        input: {
                          'aria-label': `Lock S${battle.series_ordinal} B${battle.ordinal}`,
                        },
                      }}
                      onChange={(_, checked) => {
                        setLockOverrides((previous) => ({ ...previous, [id]: checked }));
                        changed();
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    {battle.series_ordinal} / {battle.ordinal}
                  </TableCell>
                  <TableCell>
                    {battle.stop_ordinal} / {battle.daily_slot}
                  </TableCell>
                  <TableCell>
                    <TextField
                      select
                      size="small"
                      label={`Winner S${battle.series_ordinal} B${battle.ordinal}`}
                      value={battle.winner_id}
                      disabled={busy}
                      onChange={(event) => edit(index, { winner_id: Number(event.target.value) })}
                    >
                      {[tour.trainer_a_id, tour.trainer_b_id].map((id) => (
                        <MenuItem key={id} value={id}>
                          {name(id)}
                        </MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                  {(['score_a', 'score_b'] as const).map((field) => (
                    <TableCell key={field}>
                      <TextField
                        size="small"
                        type="number"
                        sx={{ width: 100 }}
                        label={`${field === 'score_a' ? 'A' : 'B'} score S${battle.series_ordinal} B${battle.ordinal}`}
                        value={battle[field] ?? ''}
                        disabled={busy}
                        onChange={(event) =>
                          edit(index, {
                            [field]: event.target.value === '' ? null : Number(event.target.value),
                          })
                        }
                      />
                    </TableCell>
                  ))}
                  <TableCell>{battle.source}</TableCell>
                  <TableCell>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        setLockOverrides((previous) => {
                          const next = { ...previous };
                          delete next[id];
                          return next;
                        });
                        changed();
                        onUse({
                          ...draft,
                          record: {
                            ...record,
                            battles: record.battles.filter((_, position) => position !== index),
                          },
                        });
                      }}
                    >
                      Make unknown
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
            {!record.battles.length && (
              <TableRow>
                <TableCell colSpan={8}>
                  Summary only: no individual battle results have been invented. Generate them above
                  when ready.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Stack>
  );
}
