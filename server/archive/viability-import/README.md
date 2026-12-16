# Viability import scripts (archived 2026-12-16)

Not compiled or run; kept for a future reroll of the viability ratings.

How the ratings in `src/reference-data/texts/viabilityDecimals.ts` were made:

1. The per-field viability calculation lives outside this repository, in
   `Pokenotes/newCodex/dataparsers/viability/` (`viabilityassigner.js`,
   `fieldratingassigner.js`, `baseviability.txt`, `viability-changes.txt`).
   Its results were loaded into the local MongoDB database `Pokenotes`,
   collection `viability`.
2. `viabilityimporter.ts` read that collection and wrote
   `src/reference-data/texts/viabilityTexts.ts` (MongoDB `Decimal128` values).
3. `decimalimporter.ts` converted that file to `viabilityDecimals.ts`
   (`decimal.js` values). The two were checked identical before
   `viabilityTexts.ts` was deleted.

`pokemonImporter.ts` wrote `src/debug/importers/pokemonInit.txt` from the same
MongoDB data. Running any of these again needs the `mongodb` package, removed
from `server/package.json`, and paths adjusted for this folder.
