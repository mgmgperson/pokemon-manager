import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import { briefStops, type MatchupCandidate, type TourBrief, type TourContext } from './tourData';
import TourBriefForm from './TourBriefForm';
import TourMatchups from './TourMatchups';
import TourRouteEditor from './TourRouteEditor';

interface Props {
  context: TourContext;
  brief: TourBrief;
  names: Record<string, string>;
  hasDraft: boolean;
  disabled: boolean;
  generating: boolean;
  onBrief: (brief: TourBrief) => void;
  onName: (id: number, name: string) => void;
  onEdited: () => void;
  onBusy: (busy: boolean) => void;
  onGenerate: () => void;
}

/** Step 1: the participants, result, month and venue route a proposal is generated from. */
export default function TourInputsPanel({
  context,
  brief,
  names,
  hasDraft,
  disabled,
  generating,
  onBrief,
  onName,
  onEdited,
  onBusy,
  onGenerate,
}: Readonly<Props>): React.JSX.Element {
  const pick = (role: 'a' | 'b', candidate: MatchupCandidate): void => {
    onName(candidate.id, candidate.name);
    onBrief({
      ...brief,
      [role === 'a' ? 'trainer_a_id' : 'trainer_b_id']: candidate.id,
      winner_id: brief.purpose === 'title' ? null : brief.winner_id,
      relative_strength: 'even',
      favored_trainer_id: null,
      source_ref: brief.source_ref ?? `Matchup context (proposal): ${candidate.reasons.join('; ')}`,
    });
  };
  const routeKey = [
    'brief',
    brief.host_region_id,
    context.snapshot,
    JSON.stringify(brief.route ?? brief.venue_ids),
    JSON.stringify(brief.new_venues),
  ].join(':');
  return (
    <Paper sx={{ p: 2 }}>
      <details open={!hasDraft}>
        <summary>
          {hasDraft
            ? 'Change inputs and generate again (optional)'
            : '1. Tour details and venue selection'}
        </summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          <Typography variant="body2">
            Choose the participants, result, month and venue route, then generate once. The sections
            below let you review and save that proposal.
          </Typography>
          <details>
            <summary>Find dated incumbents and possible challengers</summary>
            <Box sx={{ mt: 2 }}>
              <TourMatchups
                context={context}
                brief={brief}
                disabled={disabled}
                onEdited={onEdited}
                onPick={pick}
              />
            </Box>
          </details>
          <TourBriefForm
            brief={brief}
            context={context}
            names={names}
            disabled={disabled}
            onName={onName}
            onChange={onBrief}
          />
          <TourRouteEditor
            key={routeKey}
            context={context}
            regionId={brief.host_region_id}
            stops={briefStops(brief, context.venues)}
            newVenues={brief.new_venues ?? []}
            disabled={disabled}
            onBusy={onBusy}
            onEdited={onEdited}
            onUse={(proposal) =>
              onBrief({
                ...brief,
                route: proposal.stops,
                venue_ids: [],
                new_venues: proposal.new_venues,
              })
            }
          />
          <Typography variant="body2" color="text.secondary">
            Strength heuristic before conditioning on the fixed winner: 50/55/65/80%. Seeded output
            is a proposal, not historical ability.
          </Typography>
          <Button
            variant="contained"
            disabled={disabled}
            onClick={() => {
              if (
                hasDraft &&
                !window.confirm(
                  'Generate a replacement proposal using these inputs/locks? Export current manual edits first.',
                )
              )
                return;
              onGenerate();
            }}
          >
            {generating ? 'Generating…' : 'Generate result/calendar proposal'}
          </Button>
        </Stack>
      </details>
    </Paper>
  );
}
