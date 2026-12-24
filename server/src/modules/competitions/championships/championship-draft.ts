import type sqlite3 from 'sqlite3';
import { z } from 'zod';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { withSaveConnection } from '../../../infrastructure/database/save-connection';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { RequestError } from '../../../infrastructure/http/request-error';
import { findTrainer, regionName } from '../title-history/title-history.lookup';
import { positiveIdSchema } from '../title-history/title-history.validation';
import { readParticipation, type TourParticipation } from '../tours/tour-matchups';
import { readTourState, type TourState } from '../tours/tour.repository';
import { BRACKET_SIZE, drawBracket, playBracket, type BracketMatch } from './championship-bracket';
import { Entries, mayEnter, outsiderShare, pickField, type Edition } from './championship-field';
import { knownBracket, type KnownMatch } from './championship-known';
import { ageInMonth, holdsAt, seatLabel, yearRoster, type Contender, type HomeAndPeak } from './championship-roster';

// Drafts the round of 32 of past Regional Championships around their saved winners. Reads only.

const MAX_YEARS = 10;
const MAX_SCALE = 3;
const year = z.number().int().min(1900).max(2200);
const draftInput = z
  .strictObject({
    from: year,
    to: year,
    /** Left out for every region. */
    region_id: positiveIdSchema.optional(),
    /** 1 is each region's usual share of outsiders, 0 none, 2 twice as many. */
    outsider_scale: z.number().min(0).max(MAX_SCALE).default(1),
    seed: z.string().trim().min(1).max(100),
    /** Draws one edition again, around the drafted fields of the others that year. */
    redraw: z
      .strictObject({
        event_id: positiveIdSchema,
        others: z
          .array(z.strictObject({ event_id: positiveIdSchema, trainer_ids: z.array(positiveIdSchema).max(BRACKET_SIZE) }))
          .max(50),
      })
      .optional(),
  })
  .refine((input) => input.from <= input.to && input.to - input.from < MAX_YEARS, `Choose up to ${String(MAX_YEARS)} years.`);
const optionsInput = z.strictObject({ event_id: positiveIdSchema });

export interface DraftEntrant {
  id: number;
  name: string;
  region_id: number;
  region: string;
  /** Such as `age 28 · #18 (2012) · Johto E4`. */
  reason: string;
}
export interface DraftEdition {
  event_id: number;
  label: string;
  year: number;
  month: number;
  region_id: number;
  region: string;
  winner_id: number;
  /** The winner and everyone in the author's notes for it; the rest can be swapped. */
  fixed_ids: number[];
  /** In bracket order: places 0 and 1 meet first. */
  entrants: DraftEntrant[];
  rounds: BracketMatch[][];
}

interface DraftContext {
  state: TourState;
  participation: TourParticipation[];
  homes: HomeAndPeak;
  editions: Edition[];
  rosters: Map<number, Contender[]>;
  /** What the author has written about an edition, by its id. */
  known: Map<number, KnownEdition>;
}
interface KnownEdition {
  matches: KnownMatch[];
  absent: ReadonlySet<number>;
}

async function readContext(database: sqlite3.Database): Promise<DraftContext> {
  const state = await readTourState(database, null);
  const [participation, people, editions] = await Promise.all([
    readParticipation(database, state.title.gameDate),
    queryAll<{ id: number; region_id: number; peak: number | null }>(
      database,
      'SELECT id, region_id, COALESCE(peak_rating, pwtr_rating) AS peak FROM trainer WHERE region_id IS NOT NULL',
    ),
    queryAll<Edition>(
      database,
      `SELECT event.id, event.edition_label AS label, CAST(substr(event.start_date,1,4) AS INTEGER) AS year,
        CAST(substr(event.start_date,6,2) AS INTEGER) AS month, badge.region_id, award.trainer_id AS winner_id
      FROM tournament_event event
        JOIN trainer_badge award ON award.source_event_id=event.id
        JOIN badge ON badge.id=award.badge_id AND badge.category='conference' AND substr(badge.code,-7)='_winner'
      WHERE event.status='completed' ORDER BY event.start_date, event.id`,
    ),
  ]);
  const homes = new Map(people.map((person) => [person.id, { regionId: person.region_id, peak: person.peak }]));
  return { state, participation, homes, editions, rosters: new Map(), known: readKnown(state, editions) };
}

function readKnown(state: TourState, editions: readonly Edition[]): Map<number, KnownEdition> {
  const idOf = (name: string): number => {
    const trainer = state.title.trainers.find((entry) => entry.name === name);
    if (!trainer) throw new RequestError(409, `The championship notes name ${name}, who is not in this save.`);
    return trainer.id;
  };
  return new Map(
    state.notes.championships.map((entry) => {
      const edition = editions.find(({ label }) => label === entry.edition);
      if (!edition) throw new RequestError(409, `The championship notes name ${entry.edition}, which is not in this save.`);
      const matches = entry.matches.map(
        ({ round, winner, loser, loser_score: loserScore }): KnownMatch => ({
          round,
          winnerId: winner === null ? null : idOf(winner),
          loserId: idOf(loser),
          loserScore,
        }),
      );
      return [edition.id, { matches, absent: new Set(entry.absent.map(idOf)) }];
    }),
  );
}

/** The winner first, then everyone else the author has written into the edition. */
const fixedIds = ({ known }: DraftContext, { id, winner_id: winner }: Edition): number[] => [
  ...new Set([winner, ...(known.get(id)?.matches ?? []).flatMap(({ winnerId, loserId }) => (winnerId === null ? [loserId] : [winnerId, loserId]))]),
];

/** Saved winners and written matches are settled, so nobody may be drafted where it would clash. */
function settledEntries(context: DraftContext): Entries {
  const entries = new Entries();
  for (const edition of context.editions) for (const id of fixedIds(context, edition)) entries.add(edition, id);
  return entries;
}

function rosterOf(context: DraftContext, at: number): Contender[] {
  const roster = context.rosters.get(at) ?? yearRoster(context.state, context.participation, context.homes, at);
  context.rosters.set(at, roster);
  return roster;
}

/** A settled entrant, who stands whatever the entry rules say. */
function settledContender(context: DraftContext, at: number, id: number): Contender {
  const known = rosterOf(context, at).find((contender) => contender.id === id);
  if (known) return known;
  const trainer = findTrainer(context.state.title, id);
  const home = context.homes.get(id);
  if (!trainer || !home) throw new Error(`Championship entrant #${String(id)} is missing`);
  return {
    id,
    name: trainer.name,
    homeRegionId: home.regionId,
    birthdate: trainer.birthdate ?? '',
    rank: 1,
    rankLabel: '',
    seats: [],
    unrecognized: false,
  };
}

function entrant({ state }: DraftContext, contender: Contender, edition: Edition): DraftEntrant {
  const { id, name, homeRegionId, birthdate, rankLabel } = contender;
  const titles = holdsAt(contender, edition.month).map(({ scope }) => seatLabel(state, scope));
  const age = birthdate ? `age ${String(ageInMonth(birthdate, edition.year, edition.month))}` : '';
  return {
    id,
    name,
    region_id: homeRegionId,
    region: regionName(state.title, homeRegionId),
    reason: [age, rankLabel, ...titles].filter(Boolean).join(' · '),
  };
}

function drawnBracket(field: Contender[], edition: Edition, random: () => number): { bracket: Contender[]; rounds: BracketMatch[][] } {
  const bracket = drawBracket(field, random);
  return { bracket, rounds: playBracket(bracket, edition.winner_id, random) };
}

function draftEdition(
  context: DraftContext,
  edition: Edition,
  { scale, seed, entries }: { scale: number; seed: string; entries: Entries },
): DraftEdition {
  const random = seededRandom(`${seed}:${String(edition.id)}`);
  const share = outsiderShare(context.state, edition, context.editions, (id) => context.homes.get(id)?.regionId);
  // Drawn one by one, so the number varies between years as well as the names.
  const expected = Math.min(1, share * scale);
  const outsiders = Array.from({ length: BRACKET_SIZE }, () => random() < expected).filter(Boolean).length;
  const fixed = fixedIds(context, edition).map((id) => settledContender(context, edition.year, id));
  const known = context.known.get(edition.id);
  const roster = rosterOf(context, edition.year);
  const field = pickField({ roster, edition, fixed, absent: known?.absent ?? new Set(), outsiders, entries }, random);
  if (field.length < BRACKET_SIZE) throw new RequestError(409, `${edition.label} has too few trainers for a round of 32.`);
  const { bracket, rounds } = known ? knownBracket(edition.winner_id, known.matches, field, random) : drawnBracket(field, edition, random);
  for (const { id } of bracket) entries.add(edition, id);
  return {
    event_id: edition.id,
    label: edition.label,
    year: edition.year,
    month: edition.month,
    region_id: edition.region_id,
    region: regionName(context.state.title, edition.region_id),
    winner_id: edition.winner_id,
    fixed_ids: fixed.map(({ id }) => id),
    entrants: bracket.map((contender) => entrant(context, contender, edition)),
    rounds,
  };
}

export function draftChampionshipsFrom(context: DraftContext, value: unknown): DraftEdition[] {
  const input = draftInput.parse(value);
  const { redraw } = input;
  const wanted = context.editions.filter(
    (edition) =>
      edition.year >= input.from &&
      edition.year <= input.to &&
      (input.region_id === undefined || edition.region_id === input.region_id) &&
      (!redraw || redraw.event_id === edition.id),
  );
  if (!wanted.length) throw new RequestError(404, 'No finished championships in those years.');
  const entries = settledEntries(context);
  for (const other of redraw?.others ?? []) {
    const edition = context.editions.find((entry) => entry.id === other.event_id);
    if (edition && edition.id !== redraw?.event_id) for (const id of other.trainer_ids) entries.add(edition, id);
  }
  const { outsider_scale: scale, seed } = input;
  return wanted.map((edition) => draftEdition(context, edition, { scale, seed, entries }));
}

export { readContext as readChampionshipContext };

export function draftChampionships(selected: sqlite3.Database, value: unknown): Promise<DraftEdition[]> {
  return withSaveConnection(selected, false, async (database) => draftChampionshipsFrom(await readContext(database), value));
}

/** Everyone who may enter one edition, best first, for swapping by hand. */
export function championshipOptions(selected: sqlite3.Database, value: unknown): Promise<DraftEntrant[]> {
  const { event_id: eventId } = optionsInput.parse(value);
  return withSaveConnection(selected, false, async (database) => {
    const context = await readContext(database);
    const edition = context.editions.find((entry) => entry.id === eventId);
    if (!edition) throw new RequestError(404, 'That championship is not in this save.');
    const entries = settledEntries(context);
    return rosterOf(context, edition.year)
      .filter((contender) => mayEnter(contender, edition) && !entries.blocks(edition, contender.id))
      .map((contender) => entrant(context, contender, edition));
  });
}
