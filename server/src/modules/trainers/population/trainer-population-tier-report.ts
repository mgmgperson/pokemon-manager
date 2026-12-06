import { allSpecies } from '../../../reference-data/pokemon-species';
import { Types } from '../../../reference-data/enums/types';
import { SPECIAL_OWNERSHIP_KINDS } from './trainer-population-proposal.types';
import { nextPopulationTierId } from './trainer-population-run.service';
import type { PopulationTierReview } from './trainer-population-worldwide.types';

function markdown(value: unknown): string { return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|'); }
function percent(count: number, total: number): string { return `${(100 * count / Math.max(1, total)).toFixed(1)}%`; }
function statistics(values: number[]): string {
  if (!values.length) return '—';
  const summary = values.reduce((summary, value) => ({ minimum: Math.min(summary.minimum, value), maximum: Math.max(summary.maximum, value), total: summary.total + value }),
    { minimum: Infinity, maximum: -Infinity, total: 0 });
  return `${summary.minimum.toFixed(1)} / ${(summary.total / values.length).toFixed(1)} / ${summary.maximum.toFixed(1)}`;
}
function csvCell(value: string | number): string {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function renderPopulationTierReports(review: PopulationTierReview, jsonFileName = 'review.json'): { markdown: string; csv: string } {
  const { proposal, before } = review;
  const { trainers, plan, exposures } = proposal;
  const regionName = (id: number): string => plan.inspection.regions.find((region) => region.id === id)?.name ?? `Region ${id}`;
  const table = (heading: string, columns: string[], rows: unknown[][]): string[] => [
    `## ${heading}`, '', `| ${columns.join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(markdown).join(' | ')} |`), '',
  ];
  const pokemon = trainers.flatMap((trainer) => trainer.pokemon);
  const lines = ['# Worldwide active trainer tier review', '',
    `Tier: **${proposal.tierId}**. Save date: **${plan.source.gameDate}**.`, '',
    `**${trainers.length} trainers / ${pokemon.length} Pokemon**, unsaved. Active before/additions/projected: ${before.counts.active} / ${trainers.length} / ${before.counts.active + trainers.length}.`, '',
    `Exact JSON: [${markdown(jsonFileName)}](${encodeURI(jsonFileName)}). CSV indexes are zero-based positions in proposal.trainers; keys bind future saved ids.`, '',
    `Target: ${review.target.databaseFile}. Review token: ${review.reviewToken}.`, '',
    `Current top ${plan.inspection.protection.requiredCount} protected; current PWTR must remain below ${plan.inspection.protection.ceilingExclusive}. Historical peak ranks may enter the top 200.`, '',
    'This report does not approve application. A separate verified backup and explicit apply instruction are required.', '',
    ...table('Regions', ['Region', 'Before active', 'Additions', 'Projected active'], before.regions.map((region) => {
      const count = trainers.filter((trainer) => trainer.profile.regionId === region.id).length;
      return [region.name, region.counts.active, count, region.counts.active + count];
    })),
    ...table('Reference rating bands', ['PWTR interval', 'Reference', 'Before', 'Additions', 'Projected', 'Protected gap'], before.ratingBands.map((band) => {
      const count = trainers.filter((trainer) => trainer.ratingBandId === band.id).length;
      return [`${band.minimum}–<${band.maximumExclusive ?? '∞'}`, band.referenceCount, band.existing, count, band.existing + count, band.protectedShortfall];
    })),
    ...table('Worldwide tier progress', ['Tier', 'Planned', 'Applied', 'This proposal', 'Pending after apply'], plan.tiers.map((tier) => {
      const applied = review.run.applications.some((receipt) => receipt.tierId === tier.id) ? tier.additionTarget : 0;
      const current = proposal.tierId === tier.id ? trainers.length : 0;
      return [tier.id, tier.additionTarget, applied, current, tier.additionTarget - applied - current];
    })),
    ...table('Ages at save date', ['Age', 'Finished-world target', 'Before 3000+', 'Additions', 'Projected 3000+'], plan.ageTargets.bands.map((band) => {
      const existing = before.ageCounts.filter((age) => age.age >= band.minimum && age.age <= band.maximum).reduce((sum, age) => sum + age.inCoverage, 0);
      const count = trainers.filter((trainer) => trainer.age >= band.minimum && trainer.age <= band.maximum).length;
      return [`${band.minimum}–${band.maximum}`, band.target, existing, count, existing + count];
    })),
    ...table('Strength and rosters', ['Measure', 'Min / mean / max'], [
      ['Current PWTR', statistics(trainers.map((trainer) => trainer.profile.pwtrRating!))],
      ['Peak PWTR', statistics(trainers.map((trainer) => trainer.profile.peakRating!))],
      ...(['overallRating', 'typingRating', 'mixedRating', 'specialRating'] as const).map((key) => [key, statistics(trainers.map((trainer) => trainer.generalRatings[key]))]),
      ['Age', statistics(trainers.map((trainer) => trainer.age))],
      ['Roster size', statistics(trainers.map((trainer) => trainer.pokemon.length))],
      ['Pokemon levels', statistics(pokemon.map((pokemon) => pokemon.level))],
    ]),
    ...table('Specialists', ['Preferences', 'Actual trainers', 'Actual share'], [0, 1, 2].map((count) => {
      const actual = trainers.filter((trainer) => trainer.typePreferences.length === count).length;
      return [count === 0 ? 'Generalist' : `${count} type(s)`, actual, percent(actual, trainers.length)];
    })),
    ...table('Additional regional exposure', ['Additional regions', 'Actual trainers', 'Actual share'], [0, 1, 2].map((count) => {
      const actual = exposures.filter((exposure) => exposure.additionalRegionIds.length === count).length;
      return [count, actual, percent(actual, trainers.length)];
    })),
    ...table('Pokemon generations actually selected', ['Generation', 'Pokemon', 'Share'], Array.from({ length: 9 }, (_, index) => {
      const generation = index + 1;
      const count = pokemon.filter((pokemon) => allSpecies.find((species) => species.id === pokemon.speciesId)!.generation === generation).length;
      return [generation, count, percent(count, pokemon.length)];
    })),
    ...table('Exceptional ownership', ['Kind', 'Requested chance', 'Expected trainers', 'Actual trainers', 'Pokemon'], SPECIAL_OWNERSHIP_KINDS.map((kind) => {
      const setting = plan.settings.pokemon.specialOwnership[kind];
      return [kind, `${setting.chancePercent}%`, (trainers.length * setting.chancePercent / 100).toFixed(2),
        trainers.filter((trainer) => trainer.specialOwnership[kind] > 0).length, trainers.reduce((sum, trainer) => sum + trainer.specialOwnership[kind], 0)];
    })),
    `Generation preference is a **${plan.settings.pokemon.generationPreferenceChance * 100}% attempt**, not a promised roster share. Unmapped homes without additional exposure use the worldwide pool, including generation 9.`, '',
    'Exposure is proposal-only metadata, not recorded travel or badge history. Rare ownership is probabilistic; zero outcomes do not trigger rerolls.', '',
    ...table('Strongest new competitors', ['CSV index', 'Name', 'Region', 'Age', 'PWTR', 'Peak PWTR', 'Peak rank', 'Roster'],
      trainers.map((trainer, index) => ({ trainer, index })).sort((a, b) => b.trainer.profile.pwtrRating! - a.trainer.profile.pwtrRating!).slice(0, 20)
        .map(({ trainer, index }) => [index, `${trainer.profile.fname} ${trainer.profile.lname}`, regionName(trainer.profile.regionId!), trainer.age,
          trainer.profile.pwtrRating, trainer.profile.peakRating, trainer.profile.peakRank, trainer.pokemon.length])),
    '## Validation and review notes', '',
    'Validation failures: **0** in this accepted review. Incomplete proposals and allocation departures are rejected before reports are produced.', '',
    `Previously applied tiers: ${review.run.applications.map((receipt) => receipt.tierId).join(', ') || 'none'}. Current next tier: ${nextPopulationTierId(review.run) ?? 'none'}.`, '',
    ...[...review.warnings, ...review.changes].map((notice) => `- ${markdown(notice)}`), '',
    ...table('Flagged duplicate identities', ['CSV index', 'Name', 'Key'], trainers.flatMap((trainer, index) => trainer.notices.some((notice) => notice.startsWith('Duplicate'))
      ? [[index, `${trainer.profile.fname} ${trainer.profile.lname}`, trainer.key]] : [])),
  ];
  const header = ['jsonIndex', 'key', 'name', 'region', 'hometown', 'age', 'birthdate', 'pwtr', 'peakPwtr', 'peakRank', 'overall', 'typing', 'mixed', 'special',
    'rosterCount', 'levelMinMeanMax', 'typePreferences', 'additionalRegions', 'preferredGenerations', 'legendary', 'mythical', 'mega', 'gmax'];
  const csv = [header, ...trainers.map((trainer, index) => {
    const exposure = exposures.find((exposure) => exposure.trainerKey === trainer.key)!;
    return [index, trainer.key, `${trainer.profile.fname} ${trainer.profile.lname}`, regionName(trainer.profile.regionId!), trainer.profile.hometownName!,
      trainer.age, trainer.profile.birthdate, trainer.profile.pwtrRating!, trainer.profile.peakRating!, trainer.profile.peakRank!,
      trainer.generalRatings.overallRating, trainer.generalRatings.typingRating, trainer.generalRatings.mixedRating, trainer.generalRatings.specialRating,
      trainer.pokemon.length, statistics(trainer.pokemon.map((pokemon) => pokemon.level)), trainer.typePreferences.map((id) => Types[id]).join(' | '),
      exposure.additionalRegionIds.map(regionName).join(' | '), exposure.preferredGenerations.join(' | '),
      ...SPECIAL_OWNERSHIP_KINDS.map((kind) => trainer.specialOwnership[kind])];
  })].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return { markdown: `${lines.join('\n')}\n`, csv };
}
