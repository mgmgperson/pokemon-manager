import { z } from 'zod';
import {
  titleDraftSchema,
  titleKindSchema,
  TitleHistoryError,
} from '../title-history/title-history.validation';
import type { TourBrief, TourDraft } from './tour.types';

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const text = z.string().max(10000).nullable();
export const tourScopeSchema = z.strictObject({ kind: titleKindSchema, region_id: id.nullable() });
const strength = z.enum(['even', 'slight', 'clear', 'overwhelming']);
const purpose = z.enum(['title', 'friendly', 'cup']);
const evidence = z.enum(['authored', 'generated', 'persisted']);
export const tourVenueProposalSchema = z.strictObject({
  key: z.string().min(1).max(100),
  city_id: id,
  name: z.string().trim().min(1).max(1000),
  capacity: z.number().int().min(30000).max(60000),
});
const venueReference = {
  stadium_id: id.nullable(),
  venue_key: z.string().min(1).max(100).optional(),
};
export const tourStopSchema = z.strictObject({
  ordinal: z.number().int().min(1).max(15),
  ...venueReference,
  scheduled_on: z.string().max(10).nullable(),
  venue_name: z.string().min(1).max(1000),
  city_name: z.string().min(1).max(1000),
  capacity: z.number().int().nonnegative().nullable(),
});
export const tourPathInputSchema = z.strictObject({
  saveKey: z.string().length(64),
  snapshot: z.string().length(64),
  tourId: id.nullable(),
  region_id: id,
  seed: z.string().min(1).max(200),
  locks: z
    .array(z.strictObject({ ordinal: z.number().int().min(1).max(15), ...venueReference }))
    .max(15),
  new_venues: z.array(tourVenueProposalSchema).max(30),
});
const score = z.strictObject({
  ordinal: z.number().int().min(1).max(3),
  wins_a: z.number().int().min(0).max(5),
  wins_b: z.number().int().min(0).max(5),
});
const contextFields = {
  trainer_a_id: id,
  trainer_b_id: id,
  host_region_id: id,
  purpose,
  contested_scope: tourScopeSchema.nullable(),
  winner_id: id.nullable(),
  relative_strength: strength,
  favored_trainer_id: id.nullable(),
  parent_stage_event_id: id.nullable(),
  participant_a_id: id.nullable(),
  participant_b_id: id.nullable(),
  round: z.number().int().positive().nullable(),
  group_label: text,
  nickname: text,
  source_ref: text,
  notes: text,
};
export const tourRecordSchema = z.strictObject({
  tour: z.strictObject({
    ...contextFields,
    id: id.nullable(),
    status: z.enum(['scheduled', 'ongoing', 'completed', 'canceled']),
    starts_on: z.string().max(10),
    ends_on: z.string().max(10).nullable(),
    series_best_of: z.literal(3),
    battle_best_of: z.literal(9),
  }),
  series: z.array(score.extend({ source: evidence })).max(3),
  stops: z.array(tourStopSchema).max(15),
  battles: z
    .array(
      z.strictObject({
        series_ordinal: z.number().int().min(1).max(3),
        ordinal: z.number().int().min(1).max(9),
        stop_ordinal: z.number().int().min(1).max(15),
        daily_slot: z.union([z.literal(1), z.literal(2)]),
        winner_id: id,
        score_a: z.number().int().min(0).max(6).nullable(),
        score_b: z.number().int().min(0).max(6).nullable(),
        source: evidence,
      }),
    )
    .max(27),
  dates_source: evidence,
});
export const tourDraftSchema = z.strictObject({
  version: z.literal(1),
  saveKey: z.string().length(64),
  snapshot: z.string().length(64),
  record: tourRecordSchema,
  reigns: titleDraftSchema.nullable(),
  reign_links: z
    .array(
      z.strictObject({
        scope: tourScopeSchema,
        key: z.string().min(1).max(200),
        role: z.enum(['acquisition', 'ending']),
      }),
    )
    .max(100),
  reign_mode: z.enum(['finalize', 'unfinished']).optional(),
  new_venues: z.array(tourVenueProposalSchema).max(15).optional(),
});
export const tourBriefSchema = z.strictObject({
  ...contextFields,
  year: z.number().int().min(1).max(9999),
  month: z.number().int().min(1).max(12),
  starts_on: z.iso.date().nullable(),
  venue_ids: z.array(id).max(15),
  locked_series: z.array(score.nullable()).max(3),
  generate_scores: z.boolean(),
  seed: z.string().min(1).max(200),
  route: z.array(tourStopSchema).max(15).optional(),
  new_venues: z.array(tourVenueProposalSchema).max(15).optional(),
});

export function parseTourDraft(value: unknown): TourDraft {
  const parsed = tourDraftSchema.safeParse(value);
  if (!parsed.success)
    throw new TitleHistoryError(
      400,
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  return parsed.data;
}
export function parseTourBrief(value: unknown): TourBrief {
  const parsed = tourBriefSchema.safeParse(value);
  if (!parsed.success)
    throw new TitleHistoryError(
      400,
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  return parsed.data;
}
