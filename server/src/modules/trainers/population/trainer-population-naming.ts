import type { PopulationSource } from './trainer-population.repository';
import type { PopulationNamePool, PopulationNamingPreparation } from './trainer-population-worldwide.types';

function namingIssues(source: PopulationSource, pools: readonly PopulationNamePool[]): string[] {
  const issues: string[] = source.nameFrequencies.filter((row) => !['F', 'S'].includes(row.type)
    || !source.regions.some((region) => region.id === row.region_id)).map((row) => `Naming row ${row.id}: unknown region or name type`);
  for (const region of source.regions) for (const kind of ['F', 'S'] as const) {
    const rows = source.nameFrequencies.filter((row) => row.region_id === region.id && row.type === kind);
    if (!rows.some((row) => row.frequency > 0)) issues.push(`${region.name} ${kind}: no positive naming weights`);
    for (const row of rows) {
      if (!row.country?.trim() || !Number.isFinite(row.frequency) || row.frequency < 0) {
        issues.push(`${region.name} ${kind}: invalid country or frequency at row ${row.id}`);
        continue;
      }
      if (row.frequency === 0) continue;
      for (const gender of ['M', 'F'] as const) {
        const pool = pools.find((pool) => pool.kind === kind && pool.country === row.country && pool.gender === gender);
        if (!pool || pool.usable === 0 || pool.invalid > 0) {
          issues.push(`${region.name} ${kind}/${row.country}/${gender}: empty or invalid reference-name pool`);
        }
      }
    }
  }
  return issues;
}

export function preparePopulationNaming(source: PopulationSource, pools: readonly PopulationNamePool[]): PopulationNamingPreparation {
  const corrections: PopulationNamingPreparation['corrections'] = [];
  for (const region of source.regions) for (const kind of ['F', 'S'] as const) {
    const before = source.nameFrequencies.filter((row) => row.region_id === region.id && row.type === kind);
    let after = before.map(({ country, frequency }) => ({ country, frequency }));
    if (region.name === 'Haypi') {
      after = kind === 'F' ? [{ country: 'CA', frequency: 60 }, { country: 'US', frequency: 25 }, { country: 'JP', frequency: 15 }]
        : [{ country: 'JP', frequency: 60 }, { country: 'CA', frequency: 35 }, { country: 'US', frequency: 5 }];
    } else if (kind === 'F' && ['Kanto', 'Johto'].includes(region.name) && before.some((row) => row.country === 'KR' && row.frequency > 0)
      && ['M', 'F'].some((gender) => !pools.some((pool) => pool.kind === 'F' && pool.country === 'KR' && pool.gender === gender && pool.usable > 0))) {
      const usable = before.filter((row) => row.country !== 'KR');
      const total = usable.reduce((sum, row) => sum + row.frequency, 0);
      if (Number.isFinite(total) && total > 0 && usable.every((row) => Number.isFinite(row.frequency) && row.frequency >= 0)) {
        after = usable.map((row) => ({ country: row.country, frequency: row.frequency * 100 / total }));
      }
    }
    const sorted = (rows: Array<{ country: string; frequency: number }>): string => JSON.stringify(rows
      .map(({ country, frequency }) => ({ country, frequency })).sort((left, right) => left.country.localeCompare(right.country) || left.frequency - right.frequency));
    if (sorted(before) !== sorted(after)) {
      corrections.push({ regionId: region.id, regionName: region.name, kind, before, after });
    }
  }
  const corrected: PopulationSource = { ...source, nameFrequencies: [
    ...source.nameFrequencies.filter((row) => !corrections.some((correction) => correction.regionId === row.region_id && correction.kind === row.type)),
    ...corrections.flatMap((correction) => correction.after.map((row, index) => ({ ...row, id: -(index + 1), region_id: correction.regionId, type: correction.kind }))),
  ] };
  return { corrections, issuesBefore: namingIssues(source, pools), issuesAfter: namingIssues(corrected, pools) };
}
