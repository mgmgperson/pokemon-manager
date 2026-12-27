import sqlite3 from 'sqlite3';
import { simulateBattle, type BattleEvent, type BattlePokemon } from '../../../engines/battling/battle-engine';
import { fieldIdForName, pickTeam, trainerBattleRating, type BattleRules } from '../../../engines/battling/team-picker';
import { RequestError } from '../../../infrastructure/http/request-error';
import type { Fields } from '../../../reference-data/enums/fields';
import { findBattlePokemon, findBattleTrainer, findSinglesRatings } from './singles.repository';

export interface SinglesBattleResult {
  log: string[];
  winner: string;
  winner_id: number;
  /** Knockouts by each trainer. */
  score: [number, number];
  trainer1Team: string[];
  trainer2Team: string[];
}

/** The simulator tries anything out, so nothing is banned. */
const OPEN_SIXES: BattleRules = { teamSize: 6, legendaryLimit: 6 };

interface Contestant {
  id: number;
  name: string;
  team: BattlePokemon[];
}

async function readContestants(database: sqlite3.Database, ids: readonly [number, number], field: Fields): Promise<[Contestant, Contestant]> {
  const [rosters, allRatings, ...trainers] = await Promise.all([
    findBattlePokemon(database, ids),
    findSinglesRatings(database, ids, field, 'sixes_rating'),
    findBattleTrainer(database, ids[0]),
    findBattleTrainer(database, ids[1]),
  ]);
  const contestant = (side: 0 | 1): Contestant => {
    const id = ids[side];
    const trainer = trainers[side];
    if (!trainer) throw new RequestError(404, `There is no trainer ${id}`);
    const name = [trainer.fname, trainer.lname].filter(Boolean).join(' ');
    const ratings = allRatings.get(id);
    if (!ratings) throw new RequestError(400, `${name} has no ratings to battle with`);
    const team = pickTeam({ roster: rosters.get(id) ?? [], field, trainerRating: trainerBattleRating(ratings), rules: OPEN_SIXES });
    if (team.length === 0) throw new RequestError(400, `${name} has no Pokemon able to battle`);
    return { id, name, team };
  };
  return [contestant(0), contestant(1)];
}

function logLine(event: BattleEvent, trainers: readonly [Contestant, Contestant]): string {
  const { name } = trainers[event.side];
  switch (event.kind) {
    case 'lead':
      return `${name} sends out ${event.name}!`;
    case 'switch':
      return `${name} switches to ${event.name}`;
    case 'replacement':
      return `${name} sends in ${event.name}!`;
    case 'faint':
      return `${name}'s ${event.name} fainted! (knocked out by ${event.by})`;
  }
}

const teamNames = ({ team }: Contestant): string[] => team.map((pokemon) => pokemon.name);

export async function runSingles6v6Battle(
  database: sqlite3.Database,
  fieldName: string,
  trainer1Id: number,
  trainer2Id: number
): Promise<SinglesBattleResult> {
  const field = fieldIdForName(fieldName);
  if (field === null) throw new RequestError(400, `Unsupported battle field: ${fieldName}`);
  const trainers = await readContestants(database, [trainer1Id, trainer2Id], field);

  const log = trainers.map((trainer) => `** ${trainer.name} selected: ${teamNames(trainer).join(', ')} **`);
  const { winner, score } = simulateBattle({
    teams: [trainers[0].team, trainers[1].team],
    onEvent: (event) => log.push(logLine(event, trainers)),
  });
  log.push(`${trainers[winner].name} wins ${score[winner]}-${score[winner === 0 ? 1 : 0]}!`);

  return {
    log,
    winner: trainers[winner].name,
    winner_id: trainers[winner].id,
    score,
    trainer1Team: teamNames(trainers[0]),
    trainer2Team: teamNames(trainers[1]),
  };
}
