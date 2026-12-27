import type sqlite3 from 'sqlite3';
import { pickTeam } from '../../../engines/battling/team-picker';
import { seededRandom } from '../../../generators/locationPopulationGenerator';
import { Fields } from '../../../reference-data/enums/fields';
import { findBattlePokemon } from '../../battling/singles/singles.repository';
import { FOUNDERS_EXCUSED } from '../../competitions/championships/championship-draft';
import { PLACES } from '../../competitions/championships/championship-save';
import {
  championshipsFrom,
  groupDate,
  knockoutDate,
  NEW_CHAMPIONSHIP,
  overlaps,
  qualifyingDate,
  QUALIFYING_ROUNDS,
  seasonOf,
} from './championship-calendar';
import {
  drawGroups,
  drawKnockout,
  groupPairings,
  KNOCKOUT_PLACES,
  nextKnockout,
  pairQualifying,
  QUALIFIER_PLACES,
  qualifiersOf,
  type PlayedMatch,
} from './championship-rounds';
import { chooseSeason, localChance, type Hopeful } from './championship-signups';
import {
  addChampionship,
  addEntrants,
  addMatches,
  addStage,
  awardPlace,
  findActiveChampionships,
  findActiveTrainers,
  findChampionshipWinners,
  findEntrants,
  findHeldMonths,
  findPastHolders,
  findSignups,
  findStageMatches,
  findStages,
  findTemplates,
  findTitleHolders,
  findUsedEntries,
  foundChampionship,
  removeEntrants,
  saveSeeds,
  setChampionshipStatus,
  setStageStatus,
  useSharedFormat,
  type ActiveChampionship,
  type ActiveTrainer,
  type ChampionshipTemplate,
  type RoundMatch,
  type Stage,
} from './championship.repository';

// Championships in the simulation. Each step is taken the evening before, so the save's date always
// shows today's matches before they are played.

interface Evening {
  database: sqlite3.Database;
  /** The first day that can still get matches. */
  tomorrow: string;
  diceSeed: number;
}

/** The trainers able to enter anything, with the regions closed to them. */
async function readHopefuls(database: sqlite3.Database, trainers: readonly ActiveTrainer[], date: string): Promise<Hopeful[]> {
  const rosters = await findBattlePokemon(database, trainers.map(({ id }) => id));
  const [holders, winners, pastHolders, used, templates] = [
    await findTitleHolders(database),
    await findChampionshipWinners(database),
    await findPastHolders(database),
    await findUsedEntries(database, seasonOf(date).from),
    await findTemplates(database),
  ];
  const closed = new Map<number, Set<number>>();
  const close = (trainerId: number, regionId: number): void => {
    closed.set(trainerId, (closed.get(trainerId) ?? new Set()).add(regionId));
  };
  for (const { trainer_id: id, region_id: region } of [...holders, ...winners, ...used]) if (region !== null) close(id, region);
  for (const { trainer_id: id, region_name: name, founder } of pastHolders) {
    const region = templates.find((template) => template.region_name === name)?.region_id;
    if (founder && region !== undefined && name !== null && FOUNDERS_EXCUSED.includes(name)) close(id, region);
  }
  const seated = new Set(holders.map(({ trainer_id: id }) => id));
  const honoured = new Set([...holders, ...winners, ...pastHolders].map(({ trainer_id: id }) => id));

  // Entering takes six Pokemon that are not Legendary (author).
  const hasTeam = (id: number): boolean =>
    pickTeam({
      roster: rosters.get(id) ?? [],
      field: Fields.NEUTRAL,
      trainerRating: 100,
      rules: { teamSize: 6, legendaryLimit: 0 },
    }).length === 6;
  return trainers
    .filter(({ id }) => hasTeam(id))
    .map((trainer) => ({
      ...trainer,
      honoured: honoured.has(trainer.id),
      seated: seated.has(trainer.id),
      closed: closed.get(trainer.id) ?? new Set(),
    }));
}

/**
 * Dice for one championship. Named by region and date rather than row number, so whatever else is on
 * the calendar never changes them.
 */
const diceFor = (diceSeed: number, use: string, { region_id: region, start_date: start }: { region_id: number; start_date: string }) =>
  seededRandom(`${diceSeed}:${use}:${region}:${start}`);

async function foundNewChampionship(database: sqlite3.Database): Promise<void> {
  const templates = await findTemplates(database);
  if (templates.length === 0 || templates.some(({ region_name: region }) => region === NEW_CHAMPIONSHIP.region)) return;
  await foundChampionship(database, templates[0], NEW_CHAMPIONSHIP);
}

/** Puts the rest of tomorrow's season on the calendar once, with everyone's choices. */
async function planSeason({ database, tomorrow, diceSeed }: Evening): Promise<void> {
  await foundNewChampionship(database);
  const held = new Set(
    (await findHeldMonths(database, seasonOf(tomorrow).from)).map(({ template_id: id, month }) => `${id}:${month}`),
  );
  const missing = (template: ChampionshipTemplate) =>
    championshipsFrom(tomorrow, template.region_name)
      .filter(({ start_date: start }) => !held.has(`${template.id}:${start.slice(0, 7)}`))
      .map((dates) => ({ template, ...dates }));
  const planned = (await findTemplates(database)).flatMap(missing).sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (planned.length === 0) return;

  const championships = [];
  for (const { template, ...dates } of planned) {
    if (!template.has_shared_format) {
      await useSharedFormat(database, template.id);
      template.has_shared_format = 1;
    }
    const label = `${dates.start_date.slice(0, 7)} ${template.name}`;
    const id = await addChampionship(database, { template_id: template.id, label, ...dates });
    championships.push({ id, region_id: template.region_id, ...dates });
  }
  const signups = chooseSeason({
    championships,
    hopefuls: await readHopefuls(database, await findActiveTrainers(database), tomorrow),
    places: QUALIFIER_PLACES,
    diceFor: (championship) => diceFor(diceSeed, 'signups', championship),
  });
  for (const [id, field] of signups) {
    const stageId = await addStage(database, id, { type: 'swiss', participants: null, status: 'pending' });
    await addEntrants(database, stageId, field.map((hopeful) => ({ trainer_id: hopeful.id, seed: null })));
  }
}

/**
 * Closes the sign-ups and seeds the field by PWTR. Anyone who has since won here or taken a title is
 * out, and locals who went out in qualifying earlier this season may try again.
 */
async function openChampionship({ database, diceSeed }: Evening, championship: ActiveChampionship): Promise<void> {
  const { region_id: regionId, start_date: start } = championship;
  const [qualifying] = await findStages(database, championship.id);
  const signedUp = await findEntrants(database, qualifying.id);
  const signups = await findSignups(database, seasonOf(start).from);
  const earlier = signups.filter((other) => other.region_id === regionId && other.start_date < start);
  const candidates = new Set([...signedUp, ...earlier].map(({ trainer_id: id }) => id));
  const trainers = (await findActiveTrainers(database)).filter(({ id }) => candidates.has(id));
  const open = (await readHopefuls(database, trainers, start)).filter(({ closed }) => !closed.has(regionId));

  const mayStay = new Set(open.map(({ id }) => id));
  const leaving = signedUp.filter(({ trainer_id: id }) => !mayStay.has(id));
  const busy = new Set(signups.filter((other) => overlaps(other, championship)).map(({ trainer_id: id }) => id));
  const random = diceFor(diceSeed, 'returning', championship);
  const returning = open.filter(
    (hopeful) => hopeful.region_id === regionId && !busy.has(hopeful.id) && random() < localChance(hopeful, start),
  );
  await removeEntrants(database, leaving.map(({ id }) => id));
  const added = await addEntrants(database, qualifying.id, returning.map(({ id }) => ({ trainer_id: id, seed: null })));

  const pwtr = new Map(trainers.map((trainer) => [trainer.id, trainer.pwtr_rating]));
  const field = [...signedUp.filter((entrant) => !leaving.includes(entrant)), ...added].sort(
    (a, b) => (pwtr.get(b.trainer_id) ?? 0) - (pwtr.get(a.trainer_id) ?? 0) || a.trainer_id - b.trainer_id,
  );
  if (field.length < QUALIFIER_PLACES)
    throw new Error(`${championship.label} has ${field.length} sign-ups and needs ${QUALIFIER_PLACES}`);
  await saveSeeds(database, field.map(({ id }) => id));
  await setStageStatus(database, qualifying.id, 'running');
  await setChampionshipStatus(database, championship.id, 'ongoing');
}

async function drawQualifying({ database, diceSeed }: Evening, championship: ActiveChampionship, stage: Stage, matches: readonly RoundMatch[]): Promise<void> {
  const played = Math.max(0, ...matches.map(({ round }) => round));
  const entrants = await findEntrants(database, stage.id);
  if (played < QUALIFYING_ROUNDS) {
    const round = played + 1;
    const random = diceFor(diceSeed, `qualifying ${round}`, championship);
    await addMatches(database, { stageId: stage.id, round, date: qualifyingDate(championship, round) }, pairQualifying(entrants, matches, played, random));
    return;
  }
  await setStageStatus(database, stage.id, 'complete');
  const trainerOf = new Map(entrants.map(({ id, trainer_id: trainerId }) => [id, trainerId]));
  const through = qualifiersOf(entrants, matches, played).sort((a, b) => a.seed - b.seed);
  const groupStage = await addStage(database, championship.id, { type: 'group', participants: QUALIFIER_PLACES, status: 'running' });
  const qualifiers = await addEntrants(
    database,
    groupStage,
    through.map(({ id }, index) => ({ trainer_id: trainerOf.get(id) ?? 0, seed: index + 1 })),
  );
  for (const [index, pairings] of groupPairings(drawGroups(qualifiers)).entries()) {
    const round = index + 1;
    await addMatches(database, { stageId: groupStage, round, date: groupDate(championship, round) }, pairings);
  }
}

async function drawFirstKnockout({ database }: Evening, championship: ActiveChampionship, stage: Stage, matches: readonly PlayedMatch[]): Promise<void> {
  await setStageStatus(database, stage.id, 'complete');
  const bracket = drawKnockout(await findEntrants(database, stage.id), matches);
  const stageId = await addStage(database, championship.id, { type: 'single_elim', participants: KNOCKOUT_PLACES, status: 'running' });
  const entrants = await addEntrants(database, stageId, bracket.map(({ trainer_id: id, seed }) => ({ trainer_id: id, seed })));
  const date = knockoutDate(championship, KNOCKOUT_PLACES);
  await addMatches(database, { stageId, round: 1, date }, nextKnockout(entrants.map(({ id }) => id)));
}

/**
 * Gives out badges from the last 32 on, as saved brackets do, and draws the next round. Later rounds keep
 * the entrants of the first, and their matches stay in bracket order.
 */
async function drawNextKnockout({ database }: Evening, championship: ActiveChampionship, stage: Stage, matches: readonly PlayedMatch[]): Promise<void> {
  await setStageStatus(database, stage.id, 'complete');
  const winners = matches.flatMap(({ winner_id: winner }) => winner ?? []);
  const played = 2 * winners.length;
  const date = knockoutDate(championship, played);
  const place = PLACES.find(({ left }) => left === played);
  if (place) {
    const losers = matches.map((match) => (match.winner_id === match.participant_a_id ? match.participant_b_id : match.participant_a_id));
    await awardPlace(database, championship, { place: place.badge, date, entrantIds: losers });
  }
  if (winners.length === 1) {
    await awardPlace(database, championship, { place: 'winner', date, entrantIds: winners });
    await setChampionshipStatus(database, championship.id, 'completed');
    return;
  }
  const stageId = await addStage(database, championship.id, { type: 'single_elim', participants: winners.length, status: 'running' });
  await addMatches(database, { stageId, round: 1, date: knockoutDate(championship, winners.length) }, nextKnockout(winners));
}

async function drawNextRound(evening: Evening, championship: ActiveChampionship): Promise<void> {
  const stage = (await findStages(evening.database, championship.id)).at(-1);
  if (!stage) throw new Error(`${championship.label} has no stage`);
  const matches = await findStageMatches(evening.database, stage.id);
  if (matches.some(({ winner_id: winner }) => winner === null)) return;
  if (stage.stage_type === 'swiss') await drawQualifying(evening, championship, stage, matches);
  else if (stage.stage_type === 'group') await drawFirstKnockout(evening, championship, stage, matches);
  else await drawNextKnockout(evening, championship, stage, matches);
}

/** Everything championships need done between today's matches and tomorrow's. */
export async function prepareChampionships(evening: Evening): Promise<void> {
  await planSeason(evening);
  for (const championship of await findActiveChampionships(evening.database)) {
    if (championship.start_date > evening.tomorrow) continue;
    if (championship.status === 'scheduled') await openChampionship(evening, championship);
    await drawNextRound(evening, championship);
  }
}
