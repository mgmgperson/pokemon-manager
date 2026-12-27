import type sqlite3 from 'sqlite3';
import type { BattlePokemon } from '../../../engines/battling/battle-engine';
import { pickTeam, trainerBattleRating, type BattleRules } from '../../../engines/battling/team-picker';
import type { Fields } from '../../../reference-data/enums/fields';
import { findBattlePokemon, findSinglesRatings } from './singles.repository';

/** What a team is picked for. */
export interface BattleFormat {
  rules: BattleRules;
  field: Fields;
}

/** Each trainer's best team for one kind of battle. Trainers without ratings or a full team are left out. */
export async function loadTeams(
  database: sqlite3.Database,
  trainerIds: readonly number[],
  { rules, field }: BattleFormat,
): Promise<Map<number, BattlePokemon[]>> {
  const rosters = await findBattlePokemon(database, trainerIds);
  const ratings = await findSinglesRatings(database, trainerIds, field, rules.teamSize === 3 ? 'threes_rating' : 'sixes_rating');
  const teams = new Map<number, BattlePokemon[]>();
  for (const [trainerId, trainerRatings] of ratings) {
    const team = pickTeam({ roster: rosters.get(trainerId) ?? [], field, trainerRating: trainerBattleRating(trainerRatings), rules });
    if (team.length === rules.teamSize) teams.set(trainerId, team);
  }
  return teams;
}
