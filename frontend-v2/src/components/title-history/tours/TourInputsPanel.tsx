import { useState } from 'react';
import { Box, Button, Paper, Stack } from '@mui/material';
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
  onReset: () => void;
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
  onReset,
  onBusy,
  onGenerate,
}: Readonly<Props>): React.JSX.Element {
  const [formRevision, setFormRevision] = useState(0);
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
      <details open={!hasDraft} style={{ position: 'relative' }}>
        <Box component="summary" sx={{ pr: 15, lineHeight: 2.25 }}>
          1. Tour details and venues
        </Box>
        <Button
          sx={{ position: 'absolute', top: 0, right: 0 }}
          disabled={disabled}
          onClick={() => {
            onReset();
            setFormRevision((previous) => previous + 1);
          }}
        >
          Reset form
        </Button>
        <Stack key={formRevision} spacing={2} sx={{ mt: 2 }}>
          <details>
            <summary>Find matchups</summary>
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
          <Button
            variant="contained"
            disabled={disabled}
            onClick={() => {
              if (
                hasDraft &&
                !window.confirm(
                  'Replace the current proposal and its edits?',
                )
              )
                return;
              onGenerate();
            }}
          >
            {generating ? 'Generating…' : 'Generate tour'}
          </Button>
        </Stack>
      </details>
    </Paper>
  );
}
