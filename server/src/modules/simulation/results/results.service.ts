import type sqlite3 from 'sqlite3';
import type { BattleOutcome } from '../../../engines/battling/battle-engine';
import type { Fields } from '../../../reference-data/enums/fields';
import { rateMatch, type PwtrRecord } from './pwtr';
import { addPokemonTotals, findPwtrRecords, raisePeaks, saveKnockouts, saveMatchScores, savePwtrRecords } from './results.repository';

export interface FinishedMatch {
  id: number;
  /** Both sides' places in the bracket, and the trainers in them. */
  participants: readonly [number, number];
  trainers: readonly [number, number];
  field: Fields;
  outcome: BattleOutcome;
  /** Which Pokemon fainted and which one did it, in order. */
  knockouts: readonly (readonly [number, number])[];
}

export interface RatedResult {
  winnerId: number;
  loserId: number;
}

/** Who won and who lost, given both sides of a battle. */
export const resultOf = ([a, b]: readonly [number, number], { winner }: BattleOutcome): RatedResult =>
  winner === 0 ? { winnerId: a, loserId: b } : { winnerId: b, loserId: a };

/** Moves both trainers' PWTR for each result, in the order given. */
export async function moveRatings(database: sqlite3.Database, results: readonly RatedResult[]): Promise<void> {
  const records = await findPwtrRecords(database, [...new Set(results.flatMap(({ winnerId, loserId }) => [winnerId, loserId]))]);
  const recordOf = (trainerId: number): PwtrRecord => {
    const record = records.get(trainerId);
    if (!record) throw new Error(`Trainer ${trainerId} played a rated match without a PWTR`);
    return record;
  };
  for (const { winnerId, loserId } of results) {
    const { winner, loser } = rateMatch(recordOf(winnerId), recordOf(loserId));
    records.set(winnerId, winner).set(loserId, loser);
  }
  await savePwtrRecords(database, records);
  await raisePeaks(database);
}

/** The one way a match on the calendar gets its result: the score, each Pokemon's totals and PWTR together. */
export async function recordMatches(database: sqlite3.Database, matches: readonly FinishedMatch[]): Promise<void> {
  await saveMatchScores(
    database,
    matches.map(({ id, participants, field, outcome }) => ({ id, winnerId: participants[outcome.winner], score: outcome.score, field })),
  );
  await saveKnockouts(database, matches);
  await addPokemonTotals(database, matches.map(({ outcome }) => outcome));
  await moveRatings(database, matches.map(({ trainers, outcome }) => resultOf(trainers, outcome)));
}
