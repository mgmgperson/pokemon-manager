import type sqlite3 from 'sqlite3';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { ageOn } from '../championships/championship-signups';
import { seasonOf } from '../championships/championship-calendar';
import { findActiveTrainers } from '../championships/championship.repository';
import type { BrokenRule } from './trial-checks';

/** Seeded this low or lower, a winner counts as a surprise. */
const LOW_SEED = 17;
const YOUNG = 23;
const TOP = 200;

interface Standing {
  id: number;
  name: string;
  region: string;
  age: number;
  rating: number;
  overall: number;
  rank: number;
}

interface Winner {
  label: string;
  start_date: string;
  name: string;
  birthdate: string;
  local: number;
  region: string;
  seed: number;
}

export interface TrialSummary {
  from: string;
  to: string;
  matches: number;
  problems: readonly BrokenRule[];
  /** Why the trial stopped early, or null. */
  failure: string | null;
}

/** Active trainers in order of PWTR. */
async function readStandings(database: sqlite3.Database, date: string): Promise<Standing[]> {
  const names = await queryAll<{ id: number; name: string; region: string }>(
    database,
    `SELECT trainer.id, trim(trainer.fname || ' ' || COALESCE(trainer.lname, '')) AS name, region.name AS region
    FROM trainer JOIN region ON region.id = trainer.region_id`,
  );
  const nameOf = new Map(names.map((row) => [row.id, row]));
  return (await findActiveTrainers(database))
    .sort((a, b) => b.pwtr_rating - a.pwtr_rating || a.id - b.id)
    .map(({ id, birthdate, pwtr_rating: rating, overall }, index) => ({
      id,
      name: nameOf.get(id)?.name ?? String(id),
      region: nameOf.get(id)?.region ?? '',
      age: ageOn(birthdate, date),
      rating,
      overall,
      rank: index + 1,
    }));
}

const readWinners = (database: sqlite3.Database, from: string): Promise<Winner[]> =>
  queryAll(
    database,
    `SELECT event.edition_label AS label, event.start_date, trim(trainer.fname || ' ' || COALESCE(trainer.lname, '')) AS name,
      trainer.birthdate, trainer.region_id = badge.region_id AS local, home.name AS region, entrant.seed
    FROM trainer_badge award
      JOIN badge ON badge.id = award.badge_id AND badge.category = 'conference' AND substr(badge.code, -7) = '_winner'
      JOIN tournament_event event ON event.id = award.source_event_id AND event.start_date >= ?
      JOIN trainer ON trainer.id = award.trainer_id JOIN region home ON home.id = trainer.region_id
      JOIN stage_event stage ON stage.tournament_event_id = event.id
      JOIN stage_template template ON template.id = stage.stage_template_id AND template.stage_type = 'swiss'
      JOIN tournament_participant entrant ON entrant.stage_event_id = stage.id
      JOIN team_member member ON member.participant_id = entrant.id AND member.trainer_id = trainer.id
    ORDER BY event.start_date, event.id`,
    [from],
  );

/** Padded, so it also reads well in a terminal. */
function table(heads: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  const lines = [heads, ...rows].map((cells) => cells.map(String));
  const widths = heads.map((_, column) => Math.max(...lines.map((cells) => cells[column].length)));
  const [head, ...body] = lines.map((cells) => `| ${cells.map((cell, column) => cell.padEnd(widths[column])).join(' | ')} |`);
  return [head, `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`, ...body].join('\n');
}

const winnerAge = ({ birthdate, start_date: start }: Winner): number => ageOn(birthdate, start);

/** One row a season, then who won in the last one. */
function winnersSection(winners: readonly Winner[]): string {
  if (winners.length === 0) return 'None finished yet.';
  const seasons = Map.groupBy(winners, ({ start_date: start }) => seasonOf(start).to.slice(0, 4));
  const rows = [...seasons].map(([season, won]) => {
    const of = (matches: (winner: Winner) => boolean): string => `${won.filter(matches).length} of ${won.length}`;
    const ages = won.map(winnerAge).sort((a, b) => a - b);
    return [
      season,
      of(({ local }) => local === 1),
      of((winner) => winnerAge(winner) < YOUNG),
      Math.floor(ages[Math.floor(ages.length / 2)]),
      of(({ seed }) => seed >= LOW_SEED),
    ];
  });
  const latest = [...seasons.values()].at(-1) ?? [];
  return [
    table(['Season ending', 'Won by a local', `Winner under ${YOUNG}`, 'Typical age', `Seeded ${LOW_SEED} or lower`], rows),
    table(
      ['Latest season', 'Winner', 'Age', 'From', 'Seed'],
      latest.map((winner) => [winner.label, winner.name, Math.floor(winnerAge(winner)), winner.region, winner.seed]),
    ),
  ].join('\n\n');
}

function trainersSection(before: readonly Standing[], after: readonly Standing[]): string {
  const rankBefore = new Map(before.map(({ id, rank }) => [id, rank]));
  const rankAfter = new Map(after.map(({ id, rank }) => [id, rank]));
  const row = (trainer: Standing, was: number | undefined, now: number | undefined): (string | number)[] => [
    trainer.name,
    trainer.region,
    Math.floor(trainer.age),
    Math.round(trainer.overall),
    was ?? 'new',
    now ?? 'gone',
  ];
  const heads = ['Region', 'Age', 'Overall', 'Rank before', 'Rank now'];
  const rowNow = (trainer: Standing) => row(trainer, rankBefore.get(trainer.id), trainer.rank);
  const risers = after
    .slice(0, TOP)
    .sort((a, b) => (rankBefore.get(b.id) ?? before.length) - b.rank - ((rankBefore.get(a.id) ?? before.length) - a.rank));
  const placesLost = ({ id, rank }: Standing): number => (rankAfter.get(id) ?? after.length) - rank;
  const fallers = before.slice(0, TOP).sort((a, b) => placesLost(b) - placesLost(a));
  return [
    table(['Top ten', ...heads], after.slice(0, 10).map(rowNow)),
    table([`Biggest climbs into the top ${TOP}`, ...heads], risers.slice(0, 8).map(rowNow)),
    table([`Biggest falls from the top ${TOP}`, ...heads], fallers.slice(0, 8).map((trainer) => row(trainer, trainer.rank, rankAfter.get(trainer.id)))),
  ].join('\n\n');
}

function worldSection(before: readonly Standing[], after: readonly Standing[]): string {
  const compare = (label: string, measure: (standings: readonly Standing[]) => number): (string | number)[] => [label, measure(before), measure(after)];
  const count = (matches: (trainer: Standing) => boolean, places = Infinity) => (standings: readonly Standing[]): number =>
    standings.slice(0, places).filter(matches).length;
  const regions = [...new Set(before.map(({ region }) => region))].sort((a, b) => a.localeCompare(b));
  return [
    table(['The world', 'Before', 'Now'], [
      compare('Active trainers', (standings) => standings.length),
      ...[1, 10, 100, TOP, 1000].map((rank) => compare(`PWTR of rank ${rank}`, (standings) => Math.round(standings[rank - 1].rating))),
      compare('Lowest PWTR', (standings) => Math.round(standings[standings.length - 1].rating)),
      compare('Overall 90 or more', count(({ overall }) => overall >= 90)),
      compare('Overall 80 or more', count(({ overall }) => overall >= 80)),
      compare(`Under ${YOUNG} in the top 100`, count(({ age }) => age < YOUNG, 100)),
      compare('50 or older in the top 100', count(({ age }) => age >= 50, 100)),
    ]),
    table([`In the top ${TOP}`, 'Before', 'Now'], regions.map((name) => compare(name, count(({ region }) => region === name, TOP)))),
  ].join('\n\n');
}

/** One page on what happened, in Markdown. */
export async function writeReport(original: sqlite3.Database, trial: sqlite3.Database, summary: TrialSummary): Promise<string> {
  const { from, to, matches, problems, failure } = summary;
  const before = await readStandings(original, from);
  const after = await readStandings(trial, to);
  const rules = problems.map(({ rule, count, example }) => `- **${rule}:** broken ${count} times, such as ${example}`);
  return [
    `# Trial: ${from} to ${to}`,
    `${matches.toLocaleString('en-US')} matches played.`,
    ...(failure === null ? [] : [`**Stopped early.** ${to} could not be played: ${failure}`]),
    '## Rules',
    rules.length === 0 ? 'None broken.' : rules.join('\n'),
    '## Championships',
    winnersSection(await readWinners(trial, from)),
    '## Trainers',
    trainersSection(before, after),
    '## World',
    worldSection(before, after),
    '',
  ].join('\n\n');
}
