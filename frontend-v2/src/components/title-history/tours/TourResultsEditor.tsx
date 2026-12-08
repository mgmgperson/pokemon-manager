import { Box, Paper } from '@mui/material';
import { datedStops, reviewTour, withRecord, type TourContext, type TourDraft } from './tourData';
import TourBattleReroll from './TourBattleReroll';
import TourRecordEditor from './TourRecordEditor';
import TourRouteEditor from './TourRouteEditor';

interface Props {
  context: TourContext;
  draft: TourDraft;
  /** Remounts the battle and route editors when the draft is replaced wholesale. */
  editorRevision: number;
  names: Record<string, string>;
  disabled: boolean;
  /** Blocks edits that depend on the saved context or on unapplied raw JSON. */
  locked: boolean;
  onChange: (draft: TourDraft) => void;
  onEdited: () => void;
  onBusy: (busy: boolean) => void;
  run: (work: () => Promise<void>) => Promise<void>;
}

/** Step 2: series results, individual battles, venue stops and dates of a proposal. */
export default function TourResultsEditor({
  context,
  draft,
  editorRevision,
  names,
  disabled,
  locked,
  onChange,
  onEdited,
  onBusy,
  run,
}: Readonly<Props>): React.JSX.Element {
  return (
    <Paper sx={{ p: 2 }} id="tour-record-editor" tabIndex={-1}>
      <TourRecordEditor
        record={draft.record}
        names={names}
        disabled={disabled}
        onChange={(record) => onChange(withRecord(draft, record))}
      >
        <details id="tour-battle-details">
          <summary>
            Individual battle results ({draft.record.battles.length}) — view, edit or reroll
          </summary>
          <Box sx={{ mt: 2 }}>
            <TourBattleReroll
              key={editorRevision}
              draft={draft}
              names={names}
              disabled={disabled || locked}
              onBusy={onBusy}
              onEdited={onEdited}
              onUse={onChange}
            />
          </Box>
        </details>
        <details id="tour-venue-details">
          <summary>Edit individual venue stops / dates, map and route</summary>
          <Box sx={{ mt: 2 }}>
            <TourRouteEditor
              key={`draft:${String(editorRevision)}:${context.snapshot}:${String(draft.record.tour.host_region_id)}`}
              context={context}
              regionId={draft.record.tour.host_region_id}
              stops={draft.record.stops}
              newVenues={draft.new_venues ?? []}
              disabled={disabled || locked}
              onBusy={onBusy}
              onEdited={onEdited}
              onEditStops={(stops) =>
                onChange(withRecord(draft, { ...draft.record, stops, dates_source: 'authored' }))
              }
              onUse={(proposal) =>
                void run(async () => {
                  const candidate = {
                    ...draft,
                    new_venues: proposal.new_venues,
                    record: { ...draft.record, stops: proposal.stops },
                  };
                  const preview = await reviewTour(candidate);
                  const stops = datedStops(proposal.stops, preview.calendar);
                  onChange({ ...candidate, record: { ...candidate.record, stops } });
                })
              }
            />
          </Box>
        </details>
      </TourRecordEditor>
    </Paper>
  );
}
