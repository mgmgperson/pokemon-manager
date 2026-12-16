import { z } from 'zod';
import {
  nullableTextSchema,
  positiveIdSchema,
  titleDraftSchema,
  titleScopeKeySchema,
} from '../title-history/title-history.validation';
import { TOUR_VENUE_CAPACITY } from '../../../generators/tours/tourPath';

const MAX_STOPS = 15;
const id = positiveIdSchema;
const text = nullableTextSchema;
const evidence = z.enum(['authored', 'generated', 'persisted']);
const stopOrdinal = z.number().int().min(1).max(MAX_STOPS);
const seriesOrdinal = z.number().int().min(1).max(3);
const seed = z.string().min(1).max(200);
const saveContext = { saveKey: z.string().length(64), snapshot: z.string().length(64) };

export const tourVenueProposalSchema = z.strictObject({
  key: z.string().min(1).max(100),
  city_id: id,
  name: z.string().trim().min(1).max(1000),
  capacity: z.number().int().min(TOUR_VENUE_CAPACITY.min).max(TOUR_VENUE_CAPACITY.max),
});
const venueReference = {
  stadium_id: id.nullable(),
  venue_key: z.string().min(1).max(100).optional(),
};
export const tourStopSchema = z.strictObject({
  ordinal: stopOrdinal,
  ...venueReference,
  scheduled_on: z.string().max(10).nullable(),
  venue_name: z.string().min(1).max(1000),
  city_name: z.string().min(1).max(1000),
  capacity: z.number().int().nonnegative().nullable(),
});
export const tourPathInputSchema = z.strictObject({
  ...saveContext,
  tourId: id.nullable(),
  region_id: id,
  seed,
  capacity_preference: z.enum(['variety', 'large', 'strong']).default('large'),
  locks: z.array(z.strictObject({ ordinal: stopOrdinal, ...venueReference })).max(MAX_STOPS),
  new_venues: z.array(tourVenueProposalSchema).max(30),
});
const scoreSchema = z.strictObject({
  ordinal: seriesOrdinal,
  wins_a: z.number().int().min(0).max(5),
  wins_b: z.number().int().min(0).max(5),
});

// Cup tours are no longer authored; saved drafts still carry these keys as null.
const cupColumns = {
  parent_stage_event_id: z.null(),
  participant_a_id: z.null(),
  participant_b_id: z.null(),
  round: z.null(),
  group_label: z.null(),
};
const contextFields = {
  trainer_a_id: id,
  trainer_b_id: id,
  host_region_id: id,
  purpose: z.enum(['title', 'friendly']),
  contested_scope: titleScopeKeySchema.nullable(),
  winner_id: id.nullable(),
  relative_strength: z.enum(['even', 'slight', 'clear', 'overwhelming']),
  favored_trainer_id: id.nullable(),
  ...cupColumns,
  nickname: text,
  source_ref: text,
  notes: text,
};
const battleSchema = z.strictObject({
  series_ordinal: seriesOrdinal,
  ordinal: z.number().int().min(1).max(9),
  stop_ordinal: stopOrdinal,
  daily_slot: z.union([z.literal(1), z.literal(2)]),
  winner_id: id,
  score_a: z.number().int().min(0).max(6).nullable(),
  score_b: z.number().int().min(0).max(6).nullable(),
  source: evidence,
});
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
  series: z.array(scoreSchema.extend({ source: evidence })).max(3),
  stops: z.array(tourStopSchema).max(MAX_STOPS),
  battles: z.array(battleSchema).max(27),
  dates_source: evidence,
});
export const reignLinkSchema = z.strictObject({
  scope: titleScopeKeySchema,
  key: z.string().min(1).max(200),
  role: z.enum(['acquisition', 'ending']),
});
export const tourDraftSchema = z.strictObject({
  version: z.literal(1),
  ...saveContext,
  record: tourRecordSchema,
  reigns: titleDraftSchema.nullable(),
  reign_links: z.array(reignLinkSchema).max(100),
  reign_mode: z.enum(['finalize', 'unfinished']).optional(),
  new_venues: z.array(tourVenueProposalSchema).max(MAX_STOPS).optional(),
});
export const tourBriefSchema = z.strictObject({
  ...contextFields,
  year: z.number().int().min(1).max(9999),
  month: z.number().int().min(1).max(12),
  starts_on: z.iso.date().nullable(),
  venue_ids: z.array(id).max(MAX_STOPS),
  locked_series: z.array(scoreSchema.nullable()).max(3),
  generate_scores: z.boolean(),
  seed,
  route: z.array(tourStopSchema).max(MAX_STOPS).optional(),
  new_venues: z.array(tourVenueProposalSchema).max(MAX_STOPS).optional(),
});

export type TourEvidence = z.infer<typeof evidence>;
export type TourScore = z.infer<typeof scoreSchema>;
export type TourVenueProposal = z.infer<typeof tourVenueProposalSchema>;
export type TourStopDraft = z.infer<typeof tourStopSchema>;
export type TourPathInput = z.infer<typeof tourPathInputSchema>;
export type TourPathLock = TourPathInput['locks'][number];
export type TourRecord = z.infer<typeof tourRecordSchema>;
export type TourMetadata = TourRecord['tour'];
export type TourBattleDraft = TourRecord['battles'][number];
export type TourReignLink = z.infer<typeof reignLinkSchema>;
export type TourDraft = z.infer<typeof tourDraftSchema>;
export type TourBrief = z.infer<typeof tourBriefSchema>;
export type TourStrengthFields = Pick<
  TourMetadata,
  'trainer_a_id' | 'trainer_b_id' | 'relative_strength' | 'favored_trainer_id'
>;
