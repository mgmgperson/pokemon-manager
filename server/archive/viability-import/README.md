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

**Known fault, found 2026-12-26.** The importer looked for names like
`charizard_mega_x`, but the calculator calls it `charizardmegax`, so it fell
back to the normal form without saying so. The Charizard and Mewtwo Megas and
151 other forms (Battle Bond Greninja and the cap Pikachu last) were restored in `data/reference/viability-ratings.json` from
the calculator's final file, `viabilityfinv1.json`. Fourteen forms keep the
normal form's numbers on purpose, because the calculator had no tier for them:
`AEGISLASH_BLADE`, `DARMANITAN_ZEN`, `DARMANITAN_GALAR_ZEN`,
`LYCANROC_MIDNIGHT`, `TOGEDEMARU_TOTEM`, `CASTFORM_SUNNY`, `CASTFORM_RAINY`,
`CASTFORM_SNOWY`, `GOURGEIST_SMALL`, `GOURGEIST_LARGE`, `GOURGEIST_SUPER`,
`WISHIWASHI_SCHOOL`, `DREDNAW_GMAX` and `PIKACHU_STARTER`.

`pokemonImporter.ts` wrote `src/debug/importers/pokemonInit.txt` from the same
MongoDB data. Running any of these again needs the `mongodb` package, removed
from `server/package.json`, and paths adjusted for this folder.
