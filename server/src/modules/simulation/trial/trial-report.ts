import type sqlite3 from 'sqlite3';
import { queryAll } from '../../../infrastructure/database/sqlite';
import { ageOn } from '../championships/championship-signups';
import { seasonOf } from '../championships/championship-calendar';
import { findActiveTrainers } from '../championships/championship.repository';
import { trainerName } from '../names';
import type { BrokenRule } from './trial-checks';

const YOUNG = 23;
/** Ages where the growth table starts a new row. */
const AGE_GROUPS = [10, 15, 18, 23, 28, 33, 50, 60, 70];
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
    `SELECT trainer.id, ${trainerName('trainer')} AS name, region.name AS region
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
    `SELECT event.edition_label AS label, event.start_date, ${trainerName('trainer')} AS name,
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
    const typical = (measure: (winner: Winner) => number): number => Math.floor(won.map(measure).sort((a, b) => a - b)[Math.floor(won.length / 2)]);
    return [season, `${won.filter(({ local }) => local === 1).length} of ${won.length}`, typical(winnerAge), typical(({ seed }) => seed)];
  });
  const latest = [...seasons.values()].at(-1) ?? [];
  return [
    table(['Season ending', 'Won by a local', 'Typical age', 'Typical seed'], rows),
    table(
      ['Latest season', 'Winner', 'Age', 'From', 'Seed'],
      latest.map((winner) => [winner.label, winner.name, Math.floor(winnerAge(winner)), winner.region, winner.seed]),
    ),
  ].join('\n\n');
}

function trainersSection(before: readonly Standing[], after: readonly Standing[]): string {
  const wasBefore = new Map(before.map((trainer) => [trainer.id, trainer]));
  const isNow = new Map(after.map((trainer) => [trainer.id, trainer]));
  // By rating, because a few points are many places lower down.
  const change = ({ id }: Standing): number => {
    const [was, now] = [wasBefore.get(id), isNow.get(id)];
    return was && now ? now.rating - was.rating : 0;
  };
  const row = (trainer: Standing): (string | number)[] => [
    trainer.name,
    trainer.region,
    Math.floor(trainer.age),
    Math.round(trainer.overall),
    wasBefore.get(trainer.id)?.rank ?? 'new',
    isNow.get(trainer.id)?.rank ?? 'gone',
    Math.round(change(trainer)),
  ];
  const heads = ['Region', 'Age', 'Overall', 'Rank before', 'Rank now', 'PWTR'];
  const risers = after.slice(0, TOP).sort((a, b) => change(b) - change(a));
  const fallers = before.slice(0, TOP).sort((a, b) => change(a) - change(b));
  return [
    table(['Top ten', ...heads], after.slice(0, 10).map(row)),
    table([`Biggest climbs into the top ${TOP}`, ...heads], risers.slice(0, 8).map(row)),
    table([`Biggest falls from the top ${TOP}`, ...heads], fallers.slice(0, 8).map(row)),
  ].join('\n\n');
}

/** Who left and who joined, one row a year. */
async function comingsSection(database: sqlite3.Database): Promise<string> {
  const columns = await queryAll(database, "SELECT 1 FROM pragma_table_info('trainer_progress') WHERE name = 'left_on'");
  if (columns.length === 0) return 'No season has ended yet.';
  const rows = await queryAll<{ year: string; left: number; age_left: number; best_left: number; joined: number; age_joined: number; best_joined: number }>(
    database,
    `WITH mover AS (
      SELECT substr(day, 1, 4) AS year, arrived, rating.overall_rating AS overall, (julianday(day) - julianday(trainer.birthdate)) / 365.25 AS age
      FROM (SELECT trainer_id, left_on AS day, 0 AS arrived FROM trainer_progress WHERE left_on IS NOT NULL
        UNION ALL SELECT trainer_id, joined_on, 1 FROM trainer_progress WHERE joined_on IS NOT NULL) moved
        JOIN trainer ON trainer.id = moved.trainer_id JOIN rating ON rating.trainer_id = trainer.id)
    SELECT year, SUM(NOT arrived) AS "left", AVG(CASE WHEN NOT arrived THEN age END) AS age_left, MAX(CASE WHEN NOT arrived THEN overall END) AS best_left,
      SUM(arrived) AS joined, AVG(CASE WHEN arrived THEN age END) AS age_joined, MAX(CASE WHEN arrived THEN overall END) AS best_joined
    FROM mover GROUP BY 1 ORDER BY 1`,
  );
  return table(
    ['Season ending', 'Retired', 'Average age', 'Best overall', 'Joined', 'Average age', 'Best overall now'],
    rows.map((row) => [row.year, row.left, row.age_left.toFixed(0), row.best_left, row.joined, row.age_joined.toFixed(0), row.best_joined]),
  );
}

function worldSection(before: readonly Standing[], after: readonly Standing[]): string {
  const compare = (label: string, measure: (standings: readonly Standing[]) => number): (string | number)[] => [label, measure(before), measure(after)];
  const count = (matches: (trainer: Standing) => boolean, places = Infinity) => (standings: readonly Standing[]): number =>
    standings.slice(0, places).filter(matches).length;
  const regions = [...new Set(before.map(({ region }) => region))].sort((a, b) => a.localeCompare(b));
  return [
    table(['The world', 'Before', 'Now'], [
      compare('Active trainers', (standings) => standings.length),
      ...[1, 10, 100, TOP, 1000].filter((rank) => rank <= Math.min(before.length, after.length)).map((rank) => compare(`PWTR of rank ${rank}`, (standings) => Math.round(standings[rank - 1].rating))),
      compare('Lowest PWTR', (standings) => Math.round(standings[standings.length - 1].rating)),
      compare('Overall 90 or more', count(({ overall }) => overall >= 90)),
      compare('Overall 80 or more', count(({ overall }) => overall >= 80)),
      compare(`Under ${YOUNG} in the top 100`, count(({ age }) => age < YOUNG, 100)),
      compare('50 or older in the top 100', count(({ age }) => age >= 50, 100)),
    ]),
    table([`In the top ${TOP}`, 'Before', 'Now'], regions.map((name) => compare(name, count(({ region }) => region === name, TOP)))),
  ].join('\n\n');
}

interface Belongings {
  pokemon: number;
  level: number;
}

const readPokemon = async (database: sqlite3.Database): Promise<Belongings> => {
  const [row] = await queryAll<Belongings>(
    database,
    `SELECT COUNT(*) * 1.0 / COUNT(DISTINCT trainer_id) AS pokemon, AVG(level) AS level FROM pokemon
    WHERE trainer_id IN (SELECT id FROM trainer WHERE active_status = 1)`,
  );
  return row;
};

/** How overall changed, by the age people were at the start. */
function growthSection(before: readonly Standing[], after: readonly Standing[], pokemon: { before: Belongings; after: Belongings }): string {
  const isNow = new Map(after.map(({ id, overall }) => [id, overall]));
  const signed = (value: number, decimals: number): string => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(decimals)}`;
  const rows = AGE_GROUPS.map((from, index) => {
    const to = AGE_GROUPS.at(index + 1) ?? Infinity;
    const changes = before.flatMap(({ id, age, overall }) => {
      const now = isNow.get(id);
      return age >= from && age < to && now !== undefined ? [now - overall] : [];
    });
    const average = changes.reduce((sum, change) => sum + change, 0) / changes.length;
    const swing = Math.sqrt(changes.reduce((sum, change) => sum + (change - average) ** 2, 0) / changes.length);
    const ages = to === Infinity ? 'or older' : `to ${to - 1}`;
    const label = `${from} ${ages}`;
    return changes.length === 0 ? [label, 0, '', '', '', ''] : [label, changes.length, signed(average, 1), swing.toFixed(1), signed(Math.min(...changes), 0), signed(Math.max(...changes), 0)];
  });
  return [
    table(['Age at the start', 'Trainers', 'Overall, average change', 'Typical swing', 'Biggest fall', 'Biggest rise'], rows),
    table(['Pokemon', 'Before', 'Now'], [
      ['For each trainer', pokemon.before.pokemon.toFixed(1), pokemon.after.pokemon.toFixed(1)],
      ['Average level', pokemon.before.level.toFixed(1), pokemon.after.level.toFixed(1)],
    ]),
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
    '## Growth',
    growthSection(before, after, { before: await readPokemon(original), after: await readPokemon(trial) }),
    '## Leaving and joining',
    await comingsSection(trial),
    '## World',
    worldSection(before, after),
    '',
  ].join('\n\n');
}
